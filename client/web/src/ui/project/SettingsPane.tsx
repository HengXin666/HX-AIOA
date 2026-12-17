import { Button } from "@hx/ui/ui/button";
import { X } from "lucide-react";
import { Suspense } from "react";
import { lazyPreload } from "../../core/cache";
import { PageHeader } from "../kit/Panes";
import { closeSettings, PROJECT_SETTINGS_SEG } from "./routes";

const ProjectSettings = lazyPreload(() => import("./ProjectSettings"));
const WorkspaceSettings = lazyPreload(() => import("./WorkspaceSettings"));

/** 消息栏详情区里的项目设置 / 工作区设置 (#393): 对象名在第一组的标题上, 右上关掉回到列表。 */
export default function SettingsPane({ seg, id }: { seg: string; id: string }) {
  const project = seg === PROJECT_SETTINGS_SEG;
  const close = (
    <Button size="icon-sm" variant="ghost" aria-label="关闭" title="关闭" onClick={closeSettings}>
      <X />
    </Button>
  );
  return (
    <div className="flex h-full min-h-0 flex-col">
      <PageHeader title={project ? "项目设置" : "工作区设置"} actions={close} />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex w-full max-w-2xl flex-col gap-4 p-3 pb-6">
          <Suspense fallback={null}>{project ? <ProjectSettings id={id} /> : <WorkspaceSettings id={id} />}</Suspense>
        </div>
      </div>
    </div>
  );
}
