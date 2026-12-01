import type { DkComposeFile } from "@hx-aioa/protocol";
import { CodeBlock } from "@hx/ui/agent";
import { Spin } from "@hx/ui/ui/spin";
import { FileWarning, FileX } from "lucide-react";
import { useEffect, useState } from "react";
import { KitNotice, KitQuiet } from "../kit";
import type { DkApi } from "./source";

const MAX_HEIGHT = 560;
const baseName = (p: string) => p.split(/[\\/]/).pop() || p;

// compose 配置文件 (#206): 探针按项目名读这个项目容器标签里记的文件 (以安装用户的权限), 只读显示, 带路径; 读不到的写原因
// 安卓同名 (ui/docker/ComposeView.kt, 代码块是组件库 CodeBlock)
export function ComposeView({ dk, project, workdir }: { dk: DkApi; project: string; workdir?: string }) {
  const [files, setFiles] = useState<DkComposeFile[] | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    let dead = false;
    setFiles(null);
    setErr("");
    dk.compose(project).then(
      (f) => !dead && setFiles(f),
      (e: Error) => !dead && setErr(e.message),
    );
    return () => {
      dead = true;
    };
  }, [dk, project]);
  if (err)
    return (
      <KitNotice tone="danger" title="读取失败">
        {err}
      </KitNotice>
    );
  if (!files) return <Spin />;
  if (!files.length) return <KitQuiet icon={<FileX />}>这个项目的容器上没有记录配置文件 (不是用 docker compose 起的, 或 compose 版本太旧)</KitQuiet>;
  return (
    <div className="flex min-w-0 flex-col gap-4">
      {workdir && (
        <p className="text-xs text-muted-foreground">
          工作目录 <span className="font-mono text-foreground">{workdir}</span>
        </p>
      )}
      {files.map((f) =>
        f.text !== undefined ? (
          <section key={f.path} className="flex min-w-0 flex-col gap-1.5">
            <p className="truncate font-mono text-xs text-muted-foreground" title={f.path}>
              {f.path}
            </p>
            <CodeBlock code={f.text} language="yaml" title={baseName(f.path)} filename={baseName(f.path)} theme="auto" maxHeight={MAX_HEIGHT} />
          </section>
        ) : (
          <KitNotice key={f.path} tone="warning" title={<span className="font-mono">{f.path}</span>}>
            <span className="inline-flex items-center gap-1.5">
              <FileWarning className="size-3.5" />
              {f.err ?? "读不到"}
            </span>
          </KitNotice>
        ),
      )}
    </div>
  );
}
