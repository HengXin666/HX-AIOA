import { GResources } from "./glyphs";
import { Button } from "@hx/ui/ui/button";
import { ChevronRight, Server } from "lucide-react";
import { useEffect } from "react";
import { useResources, useVisible } from "../../app/hooks";
import { href, link } from "../../app/router";
import { resources } from "../../core/resources";
import { ProbeCard } from "../resources/ProbeCard";
import { Quiet, Section } from "./parts";

const SHOWN = 3;

// 资源 (对照安卓 OverviewV2.Hosts, #167 改探针卡): 前几台主机的实际用量 (1 位小数, 不写百分比); 只在总览看得见时 watch
export function Hosts({ className }: { className?: string }) {
  const { probes, hosts } = useResources();
  const visible = useVisible();
  const on = new Set(probes);
  const list = [...hosts]
    .sort(
      (a, b) =>
        Number(on.has(b.subject) || b.online) -
        Number(on.has(a.subject) || a.online),
    )
    .slice(0, SHOWN);
  const key = list.map((h) => h.subject).join("\n");
  useEffect(() => {
    resources.watch(visible ? list.map((h) => h.subject) : []);
    return () => resources.watch([]);
  }, [key, visible]);
  const online = hosts.filter((h) => on.has(h.subject) || h.online).length;
  return (
    <Section
      title="资源"
      icon={<GResources />}
      tone="success"
      count={online}
      hint={hosts.length ? `${online} / ${hosts.length} 台在线` : "在线主机"}
      className={className}
      action={
        <Button asChild size="xs" variant="ghost">
          <a href={link("res")}>
            全部
            <ChevronRight />
          </a>
        </Button>
      }
    >
      {list.length ? (
        <div className="grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(300px,1fr))]">
          {list.map((h) => (
            <a
              key={h.subject}
              href={href({ name: "res", tab: "hosts", id: h.subject })}
              className="block min-w-0"
            >
              <ProbeCard h={h} online={on.has(h.subject) || h.online} compact />
            </a>
          ))}
        </div>
      ) : (
        <Quiet icon={<Server />}>还没有探针, 在资源栏添加</Quiet>
      )}
    </Section>
  );
}
