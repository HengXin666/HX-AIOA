import { MAPPING_LEVEL_LABEL, type HxoaConn, type HxoaWorkspace, type MappingRead, type MappingScope } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Field } from "@hx/ui/ui/field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@hx/ui/ui/select";
import { FolderGit2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { hxoaConns, hxoaState, mappingClear, mappingRead, mappingSet } from "../../core/hxoa";
import { KitLoading, KitNotice, KitOverlay, KitRow } from "../kit";
import { errText, SettingsGroup } from "./parts";

// 工作区映射的行与编辑弹层 (#612 P5): 切点 ui.project.mapping 的 core: 实现; 项目设置, 域菜单与群信息 "工作区" 段共用。
// 只能选自己的 hxoa 接入 (管理令牌) 与其中开了 workers 的工作区 (同服务端 PUT /mappings/{scope} 的校验); home 库是共享契约不给映射, 只在界面去掉
const WORD: Record<MappingScope["kind"], string> = { project: "项目", domain: "本域", room: "本群" };
const UNMAPPED = "未映射";
export const MAPPING_TITLE = "工作区映射";
// 继承规则只在弹层里写一次
const RULE = "群 > 域 > 项目, 近的覆盖远的";

/** 这一层的映射说成一句: 本层自己的 / 继承自上一层 / 未映射。 */
export function mappingLine(scope: MappingScope, read: MappingRead | null, wsName?: string): string {
  if (!read) return "";
  const ws = wsName ? ` ${wsName}` : "";
  if (read.mapping) return scope.kind === "project" ? `已映射${ws}` : `${WORD[scope.kind]}覆盖${ws}`;
  if (read.effective) return `继承自${MAPPING_LEVEL_LABEL[read.effective.level]}${wsName ? ` ·${ws}` : ""}`;
  return UNMAPPED;
}

/** 编辑人自己的接入与所选接入上开了 workers 的工作区; 没启用 hxoa 时接入列表为空。 */
function useChoices(open: boolean, conn: string) {
  const [conns, setConns] = useState<HxoaConn[] | null>(null);
  const [wss, setWss] = useState<HxoaWorkspace[] | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    if (open) void hxoaConns().then((cs) => setConns(cs.filter((c) => c.kind === "admin" && !c.error)), () => setConns([]));
  }, [open]);
  useEffect(() => {
    setWss(null);
    if (!open || !conn) return;
    // 换了接入后先前那台的回应作废, 不盖掉新选的列表
    let live = true;
    void hxoaState(conn).then(
      (s) => live && (setWss(s.workspaces.filter((w) => w.workers && !w.homeLib)), setErr("")),
      (e) => live && (setWss([]), setErr(errText(e))),
    );
    return () => void (live = false);
  }, [open, conn]);
  return { conns, wss, err };
}

// 删了回落到哪一层: 群回落到域或项目, 域回落到项目, 项目没有上一层
const DROP_NOTE: Record<MappingScope["kind"], string> = {
  room: "删了本群用域或项目的映射; 连着的 Agent 不受影响。不能撤回。",
  domain: "删了本域用项目的映射; 连着的 Agent 不受影响。不能撤回。",
  project: "项目下没有自己映射的域与群不再有工作区。不能撤回。",
};

/** 编辑弹层: 选接入与工作区存; 本层有自己的映射时可删, 确认在弹层里就地切换 (overlay-nav.md: 不开第二层弹窗)。 */
export function MappingEditor({ scope, title, current, open, onClose, onChanged }: { scope: MappingScope; title: string; current?: string; open: boolean; onClose: () => void; onChanged?: () => void }) {
  const [read, setRead] = useState<MappingRead | null>(null);
  const [conn, setConn] = useState("");
  const [ws, setWs] = useState("");
  const [err, setErr] = useState("");
  const [dropping, setDropping] = useState(false);
  const { conns, wss, err: stateErr } = useChoices(open, conn);
  useEffect(() => {
    if (!open) return;
    setErr("");
    setDropping(false);
    setRead(null);
    // 继承中时接入先选生效的那台 (是自己的才选得上), 工作区不预选, 占位写当前继承的名字: 原样存会变成本层覆盖
    void mappingRead(scope).then((r) => (setRead(r), setConn(r.mapping?.conn ?? r.effective?.mapping.conn ?? ""), setWs(r.mapping?.ws ?? "")), (e) => setErr(errText(e)));
  }, [open, scope]);
  useEffect(() => {
    if (conns?.length && !conns.some((c) => c.id === conn)) setConn(conns[0]!.id);
  }, [conns, conn]);
  const save = async () => {
    try {
      await mappingSet(scope, { conn, ws });
      onChanged?.();
      onClose();
    } catch (e) {
      setErr(errText(e));
    }
  };
  const inherited = !read?.mapping && read?.effective ? read.effective : null;
  const inheritedName = inherited ? (current ?? (inherited.mapping.conn === conn ? wss?.find((w) => w.id === inherited.mapping.ws)?.name : undefined) ?? "上一层的工作区") : undefined;
  const drop = async () => {
    try {
      await mappingClear(scope);
      onChanged?.();
      onClose();
    } catch (e) {
      setErr(errText(e));
    }
  };
  const confirm = (
    <>
      <Button type="button" variant="ghost" onClick={() => (setDropping(false), setErr(""))}>
        取消
      </Button>
      <Button type="button" variant="destructive" data-mapping-drop onClick={() => void drop()}>
        删除
      </Button>
    </>
  );
  const footer = (
    <>
      {read?.mapping && (
        <Button type="button" variant="ghost" className="mr-auto text-destructive" onClick={() => setDropping(true)}>
          删除{WORD[scope.kind]}映射
        </Button>
      )}
      <Button type="button" variant="ghost" onClick={onClose}>
        取消
      </Button>
      <Button type="button" disabled={!read || !conn || !ws || !wss?.some((w) => w.id === ws)} onClick={() => void save()}>
        保存
      </Button>
    </>
  );
  return (
    <>
      <KitOverlay
        open={open}
        onClose={onClose}
        title={dropping ? `删除${WORD[scope.kind]}映射?` : title}
        description={dropping ? DROP_NOTE[scope.kind] : read ? `${mappingLine(scope, read, inheritedName ?? current)}。${RULE}` : undefined}
        footer={dropping ? confirm : footer}
        testId="mapping-editor"
      >
        {err && <KitNotice tone="danger">{err}</KitNotice>}
        {dropping ? null : !conns ? (
          <KitLoading />
        ) : !conns.length ? (
          <KitNotice tone="muted">你还没有可用的 hxoa 接入, 先在 资源 → hxoa 里接一台 (要管理令牌), 再回来选工作区</KitNotice>
        ) : (
          <>
            <Field label="hxoa 接入" description="只列你自己接的">
              <Select value={conn} onValueChange={(v) => (setConn(v), setWs(""))}>
                <SelectTrigger className="w-full" data-mapping-conn>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {conns.map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {c.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label="工作区" description="要开 workers 模式: 每个 Agent 一个工作树与分支">
              {!wss ? (
                <KitLoading />
              ) : (
                <Select value={ws} onValueChange={setWs} disabled={!wss.length}>
                  <SelectTrigger className="w-full" data-mapping-ws>
                    <SelectValue placeholder={!wss.length ? stateErr || "这台 hxoa 上没有开 workers 的工作区" : inheritedName ? `继承中: ${inheritedName}` : "选一个工作区"} />
                  </SelectTrigger>
                  <SelectContent>
                    {wss.map((w) => (
                      <SelectItem key={w.id} value={w.id}>
                        {w.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </Field>
          </>
        )}
      </KitOverlay>
    </>
  );
}

/** 一组 "工作区映射": 一行当前值, 能改的人点开编辑弹层; 不能改的只看。 */
export function MappingRow({ scope, title = MAPPING_TITLE, editable, onChanged }: { scope: MappingScope; title?: string; editable: boolean; onChanged?: () => void }) {
  const [read, setRead] = useState<MappingRead | null>(null);
  const [name, setName] = useState<string>();
  const [open, setOpen] = useState(false);
  const load = useCallback(() => void mappingRead(scope).then(setRead, () => setRead({ mapping: null, effective: null })), [scope]);
  useEffect(load, [load]);
  // 名字只有自己的接入读得到 (别人的接入不给地址与令牌)
  useEffect(() => {
    const m = read?.mapping;
    if (m && editable) void hxoaState(m.conn).then((s) => setName(s.workspaces.find((w) => w.id === m.ws)?.name), () => setName(undefined));
  }, [read, editable]);
  const changed = () => (load(), onChanged?.());
  const value = <span className="max-w-56 truncate text-sm text-muted-foreground">{read ? mappingLine(scope, read, name) : ""}</span>;
  return (
    <SettingsGroup title={title} icon={<FolderGit2 />}>
      <KitRow size="sm" lines={1} title="hxoa 工作区" sub={editable ? "选你的 hxoa 接入与其中的工作区" : "群主与管理员可改"} value={value} onOpen={editable ? () => setOpen(true) : undefined} />
      {editable && <MappingEditor scope={scope} title={title} open={open} onClose={() => setOpen(false)} onChanged={changed} />}
    </SettingsGroup>
  );
}
