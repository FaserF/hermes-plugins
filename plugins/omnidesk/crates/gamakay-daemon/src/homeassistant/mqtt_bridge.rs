use std::time::Duration;

use gamakay_protocol::HaKeyEventType;
use rumqttc::{AsyncClient, Event, Incoming, MqttOptions, QoS};
use tracing::{debug, info, warn};

use crate::config::MqttConfig;
use crate::lighting_bridge::DaemonEvent;

use super::ApiContext;
use super::mqtt_commands::handle_mqtt_command;
use super::mqtt_discovery::publish_ha_discovery;
use super::mqtt_state::publish_full_mqtt_state;
use super::mqtt_telemetry::{
    publish_omnidesk_update_state, publish_pc_and_ambilight_telemetry,
    publish_windows_update_state,
};

pub fn spawn_mqtt_bridge(mqtt_cfg: MqttConfig, ctx: ApiContext) {
    if !mqtt_cfg.enabled {
        info!(
            "MQTT bridge disabled in config (enable mqtt.enabled=true for Home Assistant Auto-Discovery)"
        );
        return;
    }

    tokio::spawn(async move {
        let mut opts = MqttOptions::new(&mqtt_cfg.client_id, &mqtt_cfg.host, mqtt_cfg.port);
        opts.set_keep_alive(Duration::from_secs(30));
        opts.set_last_will(rumqttc::LastWill::new(
            format!("{}/availability", mqtt_cfg.base_topic),
            "offline",
            QoS::AtLeastOnce,
            true,
        ));
        if let (Some(u), Some(p)) = (&mqtt_cfg.username, &mqtt_cfg.password) {
            opts.set_credentials(u, p);
        }

        let (client, mut eventloop) = AsyncClient::new(opts, 256);
        let base = mqtt_cfg.base_topic.clone();
        let disc = mqtt_cfg.discovery_prefix.clone();

        // Forward internal DaemonEvents (KC_HA_* triggers + battery telemetry) to MQTT
        let client_events = client.clone();
        let base_events = base.clone();
        let mut ev_rx = ctx.event_tx.subscribe();
        tokio::spawn(async move {
            while let Ok(ev) = ev_rx.recv().await {
                match ev {
                    DaemonEvent::SmartHomeKey(k) => {
                        let topic = format!("{base_events}/trigger/kc_ha_{:02}", k.action_id);
                        let payload = match k.event_type {
                            HaKeyEventType::LongPress => "long_press",
                            HaKeyEventType::DoubleTap => "double_tap",
                            HaKeyEventType::Release => "release",
                            HaKeyEventType::Press => "press",
                        };
                        let _ = client_events
                            .publish(topic, QoS::AtLeastOnce, false, payload)
                            .await;
                    }
                    DaemonEvent::Telemetry {
                        battery_pct,
                        profile,
                        polling_hz,
                        lighting_owner,
                        ..
                    } => {
                        let _ = client_events
                            .publish(
                                format!("{base_events}/battery/state"),
                                QoS::AtMostOnce,
                                true,
                                battery_pct.to_string(),
                            )
                            .await;
                        let _ = client_events
                            .publish(
                                format!("{base_events}/profile/state"),
                                QoS::AtMostOnce,
                                true,
                                format!("Profile {profile}"),
                            )
                            .await;
                        let _ = client_events
                            .publish(
                                format!("{base_events}/polling/state"),
                                QoS::AtMostOnce,
                                true,
                                format!("{polling_hz} Hz"),
                            )
                            .await;
                        let _ = client_events
                            .publish(
                                format!("{base_events}/owner/state"),
                                QoS::AtMostOnce,
                                true,
                                lighting_owner,
                            )
                            .await;
                    }
                }
            }
        });

        info!(
            broker = %format!("{}:{}", mqtt_cfg.host, mqtt_cfg.port),
            "Starting Home Assistant MQTT Auto-Discovery bridge"
        );

        let mut conn_failures = 0u32;
        loop {
            match eventloop.poll().await {
                Ok(Event::Incoming(Incoming::ConnAck(_))) => {
                    conn_failures = 0;
                    info!("Connected to Home Assistant MQTT broker; publishing discovery configs");
                    let client_disc = client.clone();
                    let disc_clone = disc.clone();
                    let base_clone = base.clone();
                    let ctx_clone = ctx.clone();
                    tokio::spawn(async move {
                        let _ = client_disc
                            .publish(
                                format!("{base_clone}/availability"),
                                QoS::AtLeastOnce,
                                true,
                                "online",
                            )
                            .await;
                        let _ = client_disc
                            .publish(
                                format!("{base_clone}/peripherals/availability"),
                                QoS::AtLeastOnce,
                                true,
                                "online",
                            )
                            .await;
                        if let Err(e) =
                            publish_ha_discovery(&client_disc, &disc_clone, &base_clone, &ctx_clone)
                                .await
                        {
                            warn!(error = %e, "Failed to publish HA discovery payloads");
                        }
                        publish_full_mqtt_state(&ctx_clone, &client_disc, &base_clone).await;
                    });

                    let _ = client
                        .subscribe(format!("{base}/+/set"), QoS::AtLeastOnce)
                        .await;
                    let _ = client
                        .subscribe(format!("{base}/pc/+/set"), QoS::AtLeastOnce)
                        .await;
                    let _ = client
                        .subscribe(format!("{base}/pc/case_light/set"), QoS::AtLeastOnce)
                        .await;
                    let _ = client
                        .subscribe(format!("{base}/ambilight/+/set"), QoS::AtLeastOnce)
                        .await;
                    let _ = client
                        .subscribe(format!("{base}/screen/card/set"), QoS::AtLeastOnce)
                        .await;
                    let _ = client
                        .subscribe(format!("{base}/screen/notify"), QoS::AtLeastOnce)
                        .await;
                    let _ = client
                        .subscribe(format!("{base}/update/install"), QoS::AtLeastOnce)
                        .await;

                    // Periodic telemetry loop for Host PC metrics and Ambilight state
                    let client_telemetry = client.clone();
                    let base_telemetry = base.clone();
                    let ctx_telemetry = ctx.clone();
                    tokio::spawn(async move {
                        let mut interval = tokio::time::interval(Duration::from_secs(5));
                        let mut update_check_counter = 0u32;

                        // Initial telemetry and fast OmniDesk update check
                        publish_pc_and_ambilight_telemetry(
                            &ctx_telemetry,
                            &client_telemetry,
                            &base_telemetry,
                        )
                        .await;
                        publish_omnidesk_update_state(&client_telemetry, &base_telemetry).await;

                        // Spawn slow Windows Update COM searcher in background so telemetry loop never blocks
                        let c_win = client_telemetry.clone();
                        let b_win = base_telemetry.clone();
                        tokio::task::spawn_blocking(move || {
                            let rt = tokio::runtime::Handle::current();
                            rt.block_on(publish_windows_update_state(&c_win, &b_win));
                        });

                        loop {
                            interval.tick().await;
                            publish_pc_and_ambilight_telemetry(
                                &ctx_telemetry,
                                &client_telemetry,
                                &base_telemetry,
                            )
                            .await;
                            update_check_counter += 1;
                            if update_check_counter >= 360 {
                                update_check_counter = 0;
                                publish_omnidesk_update_state(&client_telemetry, &base_telemetry)
                                    .await;
                                let c_win = client_telemetry.clone();
                                let b_win = base_telemetry.clone();
                                tokio::task::spawn_blocking(move || {
                                    let rt = tokio::runtime::Handle::current();
                                    rt.block_on(publish_windows_update_state(&c_win, &b_win));
                                });
                            }
                        }
                    });
                }
                Ok(Event::Incoming(Incoming::Publish(p))) => {
                    let payload_str = String::from_utf8_lossy(&p.payload);
                    handle_mqtt_command(&ctx, &client, &base, &p.topic, &payload_str).await;
                }
                Ok(_) => {}
                Err(e) => {
                    conn_failures += 1;
                    if conn_failures <= 3 {
                        debug!(
                            error = %e,
                            attempts = conn_failures,
                            "Connecting to MQTT broker (boot/Tailscale init)"
                        );
                    } else if conn_failures == 4 || conn_failures.is_multiple_of(12) {
                        warn!(
                            error = %e,
                            attempts = conn_failures,
                            "MQTT connection error; retrying..."
                        );
                    }
                    let backoff = match conn_failures {
                        1..=3 => 2,
                        4..=10 => 5,
                        11..=20 => 10,
                        _ => 30,
                    };
                    tokio::time::sleep(Duration::from_secs(backoff)).await;
                }
            }
        }
    });
}
