import { Tabs, TabsList, TabsTrigger } from "@hx/ui/ui/tabs";
import { Container, FolderTree } from "lucide-react";

// 与安卓 ui/term/TermSide.kt 的 SidePane 同名同值 (#206, #214 两端同名)
export type SidePane = "files" | "docker";
const PANES: { id: SidePane; label: string; icon: typeof FolderTree }[] = [
  { id: "files", label: "文件", icon: FolderTree },
  { id: "docker", label: "Docker", icon: Container },
];
const isPane = (v: string): v is SidePane => PANES.some((p) => p.id === v);

// 终端页左栏顶部的分页 (#206): 文件 / Docker, 用 HX-UI Tabs (安卓是 kit Tabs)
export function SideSwitch({ value, onChange }: { value: SidePane; onChange: (v: SidePane) => void }) {
  return (
    <Tabs value={value} onValueChange={(v) => isPane(v) && onChange(v)} className="shrink-0 border-b px-2 py-1.5">
      <TabsList aria-label="左栏" className="w-full">
        {PANES.map(({ id, label, icon: Icon }) => (
          <TabsTrigger key={id} value={id}>
            <Icon />
            {label}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  );
}
