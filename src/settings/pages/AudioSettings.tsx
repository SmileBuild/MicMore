import { useState } from "react";
import { Mic } from "lucide-react";
import { Button, Card, Select } from "../../shared/ui";
import { useSettings } from "../store";
import { api, useTask, TaskMessage } from "./shared";

export function AudioSettings() {
  const { config, patch } = useSettings();
  const task = useTask();
  const [devices, setDevices] = useState<{ id: string; label: string }[]>([]);
  return (
    <Card
      title="麦克风"
      description="检测时会请求麦克风权限。更改设备将在下次录音时使用。"
    >
      <Select
        label="输入设备"
        value={config!.microphoneDeviceId}
        onChange={(microphoneDeviceId) => patch({ microphoneDeviceId })}
        options={[
          { value: "", label: "系统默认麦克风" },
          ...(config!.microphoneDeviceId &&
          !devices.some((device) => device.id === config!.microphoneDeviceId)
            ? [
                {
                  value: config!.microphoneDeviceId,
                  label: "已选设备（检测后刷新名称）",
                },
              ]
            : []),
          ...devices
            .filter((device) => device.id !== "default")
            .map((device) => ({ value: device.id, label: device.label })),
        ]}
      />
      <Button
        disabled={task.busy}
        onClick={() =>
          void task.run(async () => {
            const result = await api().testMicrophone(
              config!.microphoneDeviceId,
            );
            setDevices(result.devices || []);
            return result;
          })
        }
      >
        <Mic size={15} />
        {task.busy ? "正在检测…" : "检测并刷新设备"}
      </Button>
      <TaskMessage message={task.message} />
    </Card>
  );
}
