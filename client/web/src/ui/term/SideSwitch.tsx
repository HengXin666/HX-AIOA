import { Container, FolderTree } from "lucide-react";

export type SidePane = "files" | "docker";
const PANES: { id: SidePane; label: string; icon: typeof FolderTree }[] = [
  { id: "files", label: "文件", icon: FolderTree },
  { id: "docker", label: "Docker", icon: Container },
];

// 终端页左栏顶部的分页 (#206): 文件 / Docker
export function SideSwitch({ value, onChange }: { value: SidePane; onChange: (v: SidePane) => void }) {
  return (
    <div role="tablist" aria-label="左栏" className="flex shrink-0 gap-1 border-b px-2 py-1.5">
      {PANES.map(({ id, label, icon: Icon }) => (
        <button
          key={id}
          type="button"
          role="tab"
          aria-selected={value === id}
          onClick={() => onChange(id)}
          className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs ${value === id ? "bg-accent text-foreground" : "text-muted-foreground hover:bg-accent/60 hover:text-foreground"}`}
        >
          <Icon className="size-3.5" />
          {label}
        </button>
      ))}
    </div>
  );
}
