// SPDX-License-Identifier: MIT
// Gamakey-OpenSoft: Windows 11 Dynamic Lighting (HID LampArray 0x59) UMDF 2.x Virtual HID Minidriver
//
// Architecture:
//   [Windows 11 Lighting Service (svchost / LampArray)]
//       |  HID Feature Reports (IDs 1..6, Usage Page 0x59)
//       v
//   [mshidumdf.sys (In-Box Microsoft HID-UMDF Mapper)]
//       |  UMDF 2.x I/O Queue (IOCTL_HID_GET_FEATURE / IOCTL_HID_SET_FEATURE)
//       v
//   [gamakay_lamparray.dll (User-Mode Driver Process: WUDFHost.exe)]
//       |  Named Pipe IPC: \\.\pipe\GamakeyLampArray
//       v
//   [gamakay-daemon.exe] ---> USB HID Feature Report 0x0F (60 Hz Zero-Flash-Wear RAM Stream) ---> [TK75 HE V2]

#include <windows.h>
#include <wdf.h>
#include <hidport.h>
#include <string.h>
#include "descriptor.h"

// Exact IPC opcodes consumed by `crates/gamakay-daemon/src/lighting_bridge.rs`
static constexpr uint8_t IPC_MSG_AUTONOMOUS   = 0x01; // [0x01, autonomous_u8]
static constexpr uint8_t IPC_MSG_MULTI_UPDATE = 0x02; // [0x02, count_u8, (lamp_u16_le, r, g, b, i) * count]
static constexpr uint8_t IPC_MSG_RANGE_UPDATE = 0x03; // [0x03, start_u16_le, end_u16_le, r, g, b, i]

static constexpr wchar_t GAMAKAY_PIPE_NAME[] = L"\\\\.\\pipe\\GamakeyLampArray";

struct DEVICE_CONTEXT {
    WDFDEVICE       Device;
    WDFWAITLOCK     StateLock;
    uint16_t        NextLampId;
    uint8_t         AutonomousMode;
    HANDLE          PipeHandle;
};

WDF_DECLARE_CONTEXT_TYPE_WITH_NAME(DEVICE_CONTEXT, GetDeviceContext);

extern "C" DRIVER_INITIALIZE DriverEntry;
EVT_WDF_DRIVER_DEVICE_ADD GamakayEvtDeviceAdd;
EVT_WDF_OBJECT_CONTEXT_CLEANUP GamakayEvtDeviceCleanup;
EVT_WDF_IO_QUEUE_IO_INTERNAL_DEVICE_CONTROL GamakayEvtInternalDeviceControl;

// -----------------------------------------------------------------------------
// Named Pipe IPC Client (Non-blocking best-effort write to `gamakay-daemon`)
// -----------------------------------------------------------------------------

static void EnsurePipeConnected(DEVICE_CONTEXT* ctx) {
    if (ctx->PipeHandle != INVALID_HANDLE_VALUE) {
        return;
    }
    HANDLE h = CreateFileW(
        GAMAKAY_PIPE_NAME,
        GENERIC_WRITE,
        0,
        nullptr,
        OPEN_EXISTING,
        FILE_ATTRIBUTE_NORMAL,
        nullptr
    );
    if (h != INVALID_HANDLE_VALUE) {
        DWORD mode = PIPE_READMODE_MESSAGE;
        SetNamedPipeHandleState(h, &mode, nullptr, nullptr);
        ctx->PipeHandle = h;
    }
}

static void SendPipeFrame(DEVICE_CONTEXT* ctx, const uint8_t* payload, DWORD len) {
    EnsurePipeConnected(ctx);
    if (ctx->PipeHandle == INVALID_HANDLE_VALUE) {
        return;
    }
    DWORD written = 0;
    if (!WriteFile(ctx->PipeHandle, payload, len, &written, nullptr)) {
        CloseHandle(ctx->PipeHandle);
        ctx->PipeHandle = INVALID_HANDLE_VALUE;
    }
}

// -----------------------------------------------------------------------------
// HID Report Handlers (Reports 1..6)
// -----------------------------------------------------------------------------

static NTSTATUS HandleGetFeature(DEVICE_CONTEXT* ctx, WDFREQUEST Request) {
    WDF_REQUEST_PARAMETERS params;
    WDF_REQUEST_PARAMETERS_INIT(&params);
    WdfRequestGetParameters(Request, &params);

    HID_XFER_PACKET packet = {};
    if (params.Parameters.DeviceIoControl.InputBufferLength < sizeof(HID_XFER_PACKET)) {
        return STATUS_BUFFER_TOO_SMALL;
    }
    RtlCopyMemory(&packet, WdfRequestWdmGetIrp(Request)->UserBuffer, sizeof(HID_XFER_PACKET));
    if (!packet.reportBuffer || packet.reportBufferLen == 0) {
        return STATUS_INVALID_PARAMETER;
    }

    switch (packet.reportId) {
        case REPORT_ID_LAMP_ARRAY_ATTRIBUTES: {
            if (packet.reportBufferLen < sizeof(LampArrayAttributesReport)) {
                return STATUS_BUFFER_TOO_SMALL;
            }
            auto* rep = reinterpret_cast<LampArrayAttributesReport*>(packet.reportBuffer);
            rep->ReportId                       = REPORT_ID_LAMP_ARRAY_ATTRIBUTES;
            rep->LampCount                      = GAMAKAY_LAMP_COUNT;
            rep->BoundingBoxWidthInMicrometers  = GAMAKAY_BOUNDING_WIDTH_UM;
            rep->BoundingBoxHeightInMicrometers = GAMAKAY_BOUNDING_HEIGHT_UM;
            rep->BoundingBoxDepthInMicrometers  = GAMAKAY_BOUNDING_DEPTH_UM;
            rep->LampArrayKind                  = GAMAKAY_LAMP_ARRAY_KIND;
            rep->MinUpdateIntervalInMicroseconds= GAMAKAY_MIN_UPDATE_INTERVAL_US;
            WdfRequestSetInformation(Request, sizeof(LampArrayAttributesReport));
            return STATUS_SUCCESS;
        }

        case REPORT_ID_LAMP_ATTRIBUTES_RESPONSE: {
            if (packet.reportBufferLen < sizeof(LampAttributesResponseReport)) {
                return STATUS_BUFFER_TOO_SMALL;
            }
            WdfWaitLockAcquire(ctx->StateLock, nullptr);
            uint16_t id = ctx->NextLampId;
            if (id >= GAMAKAY_LAMP_COUNT) {
                id = 0;
            }
            ctx->NextLampId = static_cast<uint16_t>((id + 1) % GAMAKAY_LAMP_COUNT);
            WdfWaitLockRelease(ctx->StateLock);

            const StaticLampMeta& m = GAMAKAY_TK75_ISO_LAMPS[id];
            auto* rep = reinterpret_cast<LampAttributesResponseReport*>(packet.reportBuffer);
            rep->ReportId                               = REPORT_ID_LAMP_ATTRIBUTES_RESPONSE;
            rep->Attributes.LampId                      = m.LampId;
            rep->Attributes.PositionXInMicrometers      = m.XUm;
            rep->Attributes.PositionYInMicrometers      = m.YUm;
            rep->Attributes.PositionZInMicrometers      = m.ZUm;
            rep->Attributes.UpdateLatencyInMicroseconds = m.LatencyUs;
            rep->Attributes.LampPurposes                = m.Purposes;
            rep->Attributes.RedLevelCount               = m.RedLevels;
            rep->Attributes.GreenLevelCount             = m.GreenLevels;
            rep->Attributes.BlueLevelCount              = m.BlueLevels;
            rep->Attributes.IntensityLevelCount         = m.IntensityLevels;
            rep->Attributes.IsProgrammable              = m.Programmable;
            rep->Attributes.InputBinding                = m.InputBinding;
            WdfRequestSetInformation(Request, sizeof(LampAttributesResponseReport));
            return STATUS_SUCCESS;
        }

        default:
            return STATUS_NOT_SUPPORTED;
    }
}

static NTSTATUS HandleSetFeature(DEVICE_CONTEXT* ctx, WDFREQUEST Request) {
    WDF_REQUEST_PARAMETERS params;
    WDF_REQUEST_PARAMETERS_INIT(&params);
    WdfRequestGetParameters(Request, &params);

    if (params.Parameters.DeviceIoControl.InputBufferLength < sizeof(HID_XFER_PACKET)) {
        return STATUS_BUFFER_TOO_SMALL;
    }
    HID_XFER_PACKET packet = {};
    RtlCopyMemory(&packet, WdfRequestWdmGetIrp(Request)->UserBuffer, sizeof(HID_XFER_PACKET));
    if (!packet.reportBuffer || packet.reportBufferLen == 0) {
        return STATUS_INVALID_PARAMETER;
    }

    switch (packet.reportId) {
        case REPORT_ID_LAMP_ATTRIBUTES_REQUEST: {
            if (packet.reportBufferLen < sizeof(LampAttributesRequestReport)) {
                return STATUS_BUFFER_TOO_SMALL;
            }
            const auto* req = reinterpret_cast<const LampAttributesRequestReport*>(packet.reportBuffer);
            WdfWaitLockAcquire(ctx->StateLock, nullptr);
            ctx->NextLampId = (req->LampId < GAMAKAY_LAMP_COUNT) ? req->LampId : 0;
            WdfWaitLockRelease(ctx->StateLock);
            WdfRequestSetInformation(Request, sizeof(LampAttributesRequestReport));
            return STATUS_SUCCESS;
        }

        case REPORT_ID_LAMP_MULTI_UPDATE: {
            if (packet.reportBufferLen < sizeof(LampMultiUpdateReport)) {
                return STATUS_BUFFER_TOO_SMALL;
            }
            const auto* upd = reinterpret_cast<const LampMultiUpdateReport*>(packet.reportBuffer);
            uint8_t count = (upd->LampCount <= MULTI_UPDATE_LAMP_CAPACITY)
                ? upd->LampCount
                : MULTI_UPDATE_LAMP_CAPACITY;

            uint8_t ipc[2 + MULTI_UPDATE_LAMP_CAPACITY * 6] = {};
            ipc[0] = IPC_MSG_MULTI_UPDATE;
            ipc[1] = count;
            for (uint8_t i = 0; i < count; ++i) {
                size_t off = 2 + static_cast<size_t>(i) * 6;
                uint16_t lampId = upd->LampIds[i];
                ipc[off + 0] = static_cast<uint8_t>(lampId & 0xFF);
                ipc[off + 1] = static_cast<uint8_t>((lampId >> 8) & 0xFF);
                ipc[off + 2] = upd->UpdateColors[i].RedUpdateChannel;
                ipc[off + 3] = upd->UpdateColors[i].GreenUpdateChannel;
                ipc[off + 4] = upd->UpdateColors[i].BlueUpdateChannel;
                ipc[off + 5] = upd->UpdateColors[i].IntensityUpdateChannel;
            }

            WdfWaitLockAcquire(ctx->StateLock, nullptr);
            SendPipeFrame(ctx, ipc, static_cast<DWORD>(2 + count * 6));
            WdfWaitLockRelease(ctx->StateLock);

            WdfRequestSetInformation(Request, sizeof(LampMultiUpdateReport));
            return STATUS_SUCCESS;
        }

        case REPORT_ID_LAMP_RANGE_UPDATE: {
            if (packet.reportBufferLen < sizeof(LampRangeUpdateReport)) {
                return STATUS_BUFFER_TOO_SMALL;
            }
            const auto* rng = reinterpret_cast<const LampRangeUpdateReport*>(packet.reportBuffer);
            uint8_t ipc[9] = {
                IPC_MSG_RANGE_UPDATE,
                static_cast<uint8_t>(rng->LampIdStart & 0xFF),
                static_cast<uint8_t>((rng->LampIdStart >> 8) & 0xFF),
                static_cast<uint8_t>(rng->LampIdEnd & 0xFF),
                static_cast<uint8_t>((rng->LampIdEnd >> 8) & 0xFF),
                rng->UpdateColor.RedUpdateChannel,
                rng->UpdateColor.GreenUpdateChannel,
                rng->UpdateColor.BlueUpdateChannel,
                rng->UpdateColor.IntensityUpdateChannel,
            };

            WdfWaitLockAcquire(ctx->StateLock, nullptr);
            SendPipeFrame(ctx, ipc, sizeof(ipc));
            WdfWaitLockRelease(ctx->StateLock);

            WdfRequestSetInformation(Request, sizeof(LampRangeUpdateReport));
            return STATUS_SUCCESS;
        }

        case REPORT_ID_LAMP_ARRAY_CONTROL: {
            if (packet.reportBufferLen < sizeof(LampArrayControlReport)) {
                return STATUS_BUFFER_TOO_SMALL;
            }
            const auto* ctrl = reinterpret_cast<const LampArrayControlReport*>(packet.reportBuffer);
            uint8_t ipc[2] = { IPC_MSG_AUTONOMOUS, static_cast<uint8_t>(ctrl->AutonomousMode ? 1 : 0) };

            WdfWaitLockAcquire(ctx->StateLock, nullptr);
            ctx->AutonomousMode = ipc[1];
            SendPipeFrame(ctx, ipc, sizeof(ipc));
            WdfWaitLockRelease(ctx->StateLock);

            WdfRequestSetInformation(Request, sizeof(LampArrayControlReport));
            return STATUS_SUCCESS;
        }

        default:
            return STATUS_NOT_SUPPORTED;
    }
}

// -----------------------------------------------------------------------------
// UMDF 2.x WDF Entrypoints & HID Minidriver Dispatch
// -----------------------------------------------------------------------------

extern "C" NTSTATUS DriverEntry(PDRIVER_OBJECT DriverObject, PUNICODE_STRING RegistryPath) {
    WDF_DRIVER_CONFIG config;
    WDF_DRIVER_CONFIG_INIT(&config, GamakayEvtDeviceAdd);
    return WdfDriverCreate(DriverObject, RegistryPath, WDF_NO_OBJECT_ATTRIBUTES, &config, WDF_NO_HANDLE);
}

NTSTATUS GamakayEvtDeviceAdd(WDFDRIVER /*Driver*/, PWDFDEVICE_INIT DeviceInit) {
    WdfFdoInitSetFilter(DeviceInit);

    WDF_OBJECT_ATTRIBUTES attrs;
    WDF_OBJECT_ATTRIBUTES_INIT_CONTEXT_TYPE(&attrs, DEVICE_CONTEXT);
    attrs.EvtCleanupCallback = GamakayEvtDeviceCleanup;

    WDFDEVICE device;
    NTSTATUS status = WdfDeviceCreate(&DeviceInit, &attrs, &device);
    if (!NT_SUCCESS(status)) {
        return status;
    }

    DEVICE_CONTEXT* ctx = GetDeviceContext(device);
    ctx->Device         = device;
    ctx->NextLampId     = 0;
    ctx->AutonomousMode = 1;
    ctx->PipeHandle     = INVALID_HANDLE_VALUE;

    status = WdfWaitLockCreate(WDF_NO_OBJECT_ATTRIBUTES, &ctx->StateLock);
    if (!NT_SUCCESS(status)) {
        return status;
    }

    WDF_IO_QUEUE_CONFIG queueCfg;
    WDF_IO_QUEUE_CONFIG_INIT_DEFAULT_QUEUE(&queueCfg, WdfIoQueueDispatchParallel);
    queueCfg.EvtIoInternalDeviceControl = GamakayEvtInternalDeviceControl;

    WDFQUEUE queue;
    return WdfIoQueueCreate(device, &queueCfg, WDF_NO_OBJECT_ATTRIBUTES, &queue);
}

void GamakayEvtDeviceCleanup(WDFOBJECT DeviceObject) {
    DEVICE_CONTEXT* ctx = GetDeviceContext(DeviceObject);
    if (ctx && ctx->PipeHandle != INVALID_HANDLE_VALUE) {
        CloseHandle(ctx->PipeHandle);
        ctx->PipeHandle = INVALID_HANDLE_VALUE;
    }
}

void GamakayEvtInternalDeviceControl(
    WDFQUEUE Queue,
    WDFREQUEST Request,
    size_t /*OutputBufferLength*/,
    size_t /*InputBufferLength*/,
    ULONG IoControlCode
) {
    WDFDEVICE device = WdfIoQueueGetDevice(Queue);
    DEVICE_CONTEXT* ctx = GetDeviceContext(device);
    NTSTATUS status = STATUS_NOT_SUPPORTED;

    switch (IoControlCode) {
        case IOCTL_HID_GET_DEVICE_DESCRIPTOR: {
            WDFMEMORY memory;
            status = WdfRequestRetrieveOutputMemory(Request, &memory);
            if (NT_SUCCESS(status)) {
                HID_DESCRIPTOR desc = {};
                desc.bLength                         = sizeof(HID_DESCRIPTOR);
                desc.bDescriptorType                 = HID_HID_DESCRIPTOR_TYPE;
                desc.bcdHID                          = 0x0111;
                desc.bCountry                        = 0x09; // German ISO-DE
                desc.bNumDescriptors                 = 1;
                desc.DescriptorList[0].bReportType   = HID_REPORT_DESCRIPTOR_TYPE;
                desc.DescriptorList[0].wReportLength = sizeof(GAMAKAY_LAMPARRAY_REPORT_DESCRIPTOR);
                status = WdfMemoryCopyFromBuffer(memory, 0, &desc, sizeof(desc));
                if (NT_SUCCESS(status)) {
                    WdfRequestSetInformation(Request, sizeof(desc));
                }
            }
            break;
        }

        case IOCTL_HID_GET_REPORT_DESCRIPTOR: {
            WDFMEMORY memory;
            status = WdfRequestRetrieveOutputMemory(Request, &memory);
            if (NT_SUCCESS(status)) {
                status = WdfMemoryCopyFromBuffer(
                    memory,
                    0,
                    const_cast<uint8_t*>(GAMAKAY_LAMPARRAY_REPORT_DESCRIPTOR),
                    sizeof(GAMAKAY_LAMPARRAY_REPORT_DESCRIPTOR)
                );
                if (NT_SUCCESS(status)) {
                    WdfRequestSetInformation(Request, sizeof(GAMAKAY_LAMPARRAY_REPORT_DESCRIPTOR));
                }
            }
            break;
        }

        case IOCTL_HID_GET_DEVICE_ATTRIBUTES: {
            WDFMEMORY memory;
            status = WdfRequestRetrieveOutputMemory(Request, &memory);
            if (NT_SUCCESS(status)) {
                HID_DEVICE_ATTRIBUTES attr = {};
                attr.Size          = sizeof(HID_DEVICE_ATTRIBUTES);
                attr.VendorID      = 0x3151;
                attr.ProductID     = 0x5031; // Virtual LampArray Companion PID
                attr.VersionNumber = 0x0100;
                status = WdfMemoryCopyFromBuffer(memory, 0, &attr, sizeof(attr));
                if (NT_SUCCESS(status)) {
                    WdfRequestSetInformation(Request, sizeof(attr));
                }
            }
            break;
        }

        case IOCTL_HID_GET_FEATURE:
            status = HandleGetFeature(ctx, Request);
            break;

        case IOCTL_HID_SET_FEATURE:
            status = HandleSetFeature(ctx, Request);
            break;

        default:
            status = STATUS_NOT_SUPPORTED;
            break;
    }

    WdfRequestComplete(Request, status);
}
