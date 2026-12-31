import { useEffect, useState } from "react";
import { Button, Card, Select, Toggle } from "../../shared/ui";
import { useSettings } from "../store";
import type {
  AppConfig,
  SystemPermissions,
  UpdateState,
  RuntimeHealth,
} from "../../shared/micmore";
import { api, useTask, TaskMessage } from "./shared";

export function PrivacySettings() {
  const { config, patch } = useSettings();
  const task = useTask();
  const [update, setUpdate] = useState<UpdateState | null>(null);
  const [health, setHealth] = useState<RuntimeHealth | null>(null);
  const [permissions, setPermissions] = useState<SystemPermissions | null>(
    null,
  );
  useEffect(() => {
    api()
      .getUpdateState()
      .then(setUpdate)
      .catch(() => {});
    api()
      .getRuntimeHealth()
      .then(setHealth)
      .catch(() => {});
    api()
      .getSystemPermissions()
      .then(setPermissions)
      .catch(() => {});
    return api().onUpdateState(setUpdate);
  }, []);
  return (
    <>
      <Card title="隐私与本地数据">
        <p>
          录音仅用于本次识别，不保存到磁盘。历史默认关闭。配置的第三方服务适用该服务自己的数据政策。
        </p>
        <p>
          密钥存储：
          {config!.securityMode === "encrypted"
            ? "系统安全存储加密"
            : "系统安全存储不可用，密钥仅在本次运行有效"}
        </p>
        <Toggle
          label="记录脱敏诊断"
          checked={config!.diagnosticsEnabled}
          onChange={(diagnosticsEnabled) => patch({ diagnosticsEnabled })}
        />
        <Toggle
          label="本地匿名质量汇总"
          description="仅保存次数与耗时，当前不上传。"
          checked={config!.anonymousMetricsEnabled}
          onChange={(anonymousMetricsEnabled) =>
            patch({ anonymousMetricsEnabled })
          }
        />
        <div className="actions">
          <Button
            onClick={() => void task.run(() => api().exportDiagnostics())}
          >
            导出诊断
          </Button>
          <Button
            onClick={() => void task.run(() => api().clearQualityMetrics())}
          >
            清除质量汇总
          </Button>
        </div>
      </Card>
      {permissions?.platform === "darwin" && (
        <Card
          title="macOS 权限"
          description={`麦克风：${permissions.microphone} · 辅助功能：${permissions.accessibility}`}
        >
          <Button
            onClick={() =>
              void task.run(async () => {
                setPermissions(
                  await api().requestSystemPermission("accessibility"),
                );
              })
            }
          >
            请求辅助功能权限
          </Button>
        </Card>
      )}
      <Card title="应用更新">
        <Toggle
          label="自动检查更新"
          description="下载和重启安装由你操作。"
          checked={config!.autoUpdateEnabled}
          onChange={(autoUpdateEnabled) => patch({ autoUpdateEnabled })}
        />
        <Select
          label="更新通道"
          value={config!.updateChannel}
          onChange={(value) =>
            patch({ updateChannel: value as AppConfig["updateChannel"] })
          }
          options={[
            { value: "stable", label: "Stable" },
            { value: "beta", label: "Beta" },
            { value: "alpha", label: "Alpha" },
          ]}
        />
        <p role="status">
          {update?.phase === "development"
            ? "开发环境不检查远端更新"
            : `${update?.phase || "尚未检查"} ${update?.version || ""}`}{" "}
          {update?.phase === "downloading" && `${Math.round(update.percent)}%`}{" "}
          {update?.error}
        </p>
        <div className="actions">
          <Button
            disabled={task.busy}
            onClick={() => void task.run(() => api().checkForUpdates())}
          >
            检查更新
          </Button>
          {update?.phase === "available" && (
            <Button onClick={() => void task.run(() => api().downloadUpdate())}>
              下载更新
            </Button>
          )}
          {update?.phase === "downloaded" && (
            <Button
              variant="primary"
              onClick={() => void task.run(() => api().installUpdate())}
            >
              重启并安装
            </Button>
          )}
        </div>
      </Card>
      {health?.recoveredFromUncleanExit && (
        <Card
          title={health.safeMode ? "安全启动中" : "已从异常退出中恢复"}
          description="配置和模型已保留。安全启动会暂停模型预热与自动更新。"
        >
          <Button
            onClick={() =>
              void task.run(async () => {
                const result = await api().clearRecoveryState();
                setHealth(await api().getRuntimeHealth());
                return result;
              })
            }
          >
            确认已恢复
          </Button>
        </Card>
      )}
      <TaskMessage message={task.message} />
    </>
  );
}
