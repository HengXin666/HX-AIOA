import { CODE_SITE_TEXT, MAPPING_BINDS_MAX, MAPPING_LEVEL_LABEL, WS_BIND_NOTE_MAX, type HxoaConn, type HxoaWorkspace, type Mapping, type MappingRead, type MappingScope, type WsBind, type WsBindInput } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Field } from "@hx/ui/ui/field";
import { Input } from "@hx/ui/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@hx/ui/ui/select";
import { FolderGit2, Plus, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { hxoaConns, hxoaState, mappingClear, mappingRead, mappingSet } from "../../core/hxoa";
import { KitForm, KitLoading, KitNotice, KitOverlay, KitRow, KitRowGroup } from "../kit";
import { errText, SettingsGroup } from "./parts";

// 工作区映射的行与编辑弹层 (#612 P5): 切点 ui.project.mapping 的 core: 实现; 项目设置, 域菜单与群信息 "工作区" 段共用。
// 一层可绑多个工作区 (#700); 只能选自己的 hxoa 接入 (管理令牌) 与其中开了 workers 的工作区 (同服务端 PUT /mappings/{scope} 的校验); home 库是共享契约不给映射, 只在界面去掉
const WORD: Record<MappingScope["kind"], string> = { project: "项目", domain: "本域", room: "本群" };
const UNMAPPED = "未映射";
export const MAPPING_TITLE = "代码位置映射";
// 继承只按当前层说一句; 项目是最上层不用说
const RULE: Record<MappingScope["kind"], string> = { project: "", domain: "本域设置会覆盖项目设置", room: "本群设置会覆盖域与项目设置" };

/** 绑定的工作区说成几个字: 一个写名字, 多个写个数 (名字是建映射时记的快照)。 */
export const bindsLabel = (m: Pick<Mapping, "binds" | "ws"> | null | undefined): string | undefined => (!m ? undefined : m.binds.length > 1 ? `${m.binds.length} 个工作区` : (m.binds[0]?.name ?? undefined));

/** 这一层的映射说成一句: 本层自己的 / 继承自上一层 / 未映射。 */
export function mappingLine(scope: MappingScope, read: MappingRead | null, wsName?: string): string {
  if (!read) return "";
  const own = wsName ?? bindsLabel(read.mapping);
  const ws = own ? ` ${own}` : "";
  if (read.mapping) return scope.kind === "project" ? `已映射${ws}` : `${WORD[scope.kind]}覆盖${ws}`;
  const up = wsName ?? bindsLabel(read.effective?.mapping);
  if (read.effective) return `继承自${MAPPING_LEVEL_LABEL[read.effective.level]}${up ? ` · ${up}` : ""}`;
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
// 列表里一行要显示的: 绑定本身加名字与接入名 (已存的用快照, 刚加的用这次选的)
type Draft = WsBindInput & { name: string; host: string };
const draftOf = (b: WsBind): Draft => ({ conn: b.conn, ws: b.ws, ...(b.note ? { note: b.note } : {}), name: b.name ?? b.ws, host: b.host ?? "" });

/** 编辑弹层: 一张绑定列表 (增, 删, 每个可写一句用途), 保存整张; 本层有自己的映射且列表删空时 "保存" 换成删除, 确认在弹层里就地切换 (overlay-nav.md: 不开第二层弹窗)。 */
export function MappingEditor({ scope, title, open, onClose, onChanged }: { scope: MappingScope; title: string; current?: string; open: boolean; onClose: () => void; onChanged?: () => void }) {
  const [read, setRead] = useState<MappingRead | null>(null);
  const [list, setList] = useState<Draft[]>([]);
  const [conn, setConn] = useState("");
  const [note, setNote] = useState("");
  const [err, setErr] = useState("");
  const [dropping, setDropping] = useState(false);
  // 添加区默认收起, 点 "添加工作区" 才展开; 选中工作区即进列表并收起, 整张列表只在 "保存" 时提交一次
  const [adding, setAdding] = useState(false);
  const { conns, wss, err: stateErr } = useChoices(open, conn);
  useEffect(() => {
    if (!open) return;
    setErr("");
    setDropping(false);
    setRead(null);
    setNote("");
    setAdding(false);
    // 继承中时列表从空开始: 存了就是本层覆盖
    void mappingRead(scope).then((r) => (setRead(r), setList((r.mapping?.binds ?? []).map(draftOf))), (e) => setErr(errText(e)));
  }, [open, scope]);
  useEffect(() => {
    if (conns?.length && !conns.some((c) => c.id === conn)) setConn(conns[0]!.id);
  }, [conns, conn]);
  const taken = (w: string) => list.some((b) => b.conn === conn && b.ws === w);
  const free = wss?.filter((w) => !taken(w.id)) ?? null;
  const add = (id: string) => {
    const w = wss?.find((x) => x.id === id);
    if (!w || taken(w.id)) return;
    const n = note.trim().slice(0, WS_BIND_NOTE_MAX);
    setList([...list, { conn, ws: w.id, ...(n ? { note: n } : {}), name: w.name, host: conns?.find((c) => c.id === conn)?.name ?? "" }]);
    setNote("");
    setAdding(false);
  };
  const save = async () => {
    try {
      await mappingSet(scope, { binds: list.map(({ conn: c, ws: w, note: n }) => ({ conn: c, ws: w, ...(n ? { note: n } : {}) })) });
      onChanged?.();
      onClose();
    } catch (e) {
      setErr(errText(e));
    }
  };
  const inherited = !read?.mapping && read?.effective ? read.effective : null;
  // 副标题跟着草稿走: 列表与已存的不同时写 "N 个工作区, 待保存", 不停在已存的个数
  const keyOf = (bs: { conn: string; ws: string; note?: string }[]) => bs.map((b) => `${b.conn}/${b.ws}/${b.note ?? ""}`).join("|");
  const dirty = Boolean(read) && keyOf(list) !== keyOf(read?.mapping?.binds ?? []);
  const line = !read ? "" : dirty && list.length ? `${list.length} 个工作区, 待保存` : mappingLine(scope, read);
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
  // 本层有映射且列表删空了, "保存" 的位置换成 "删除本层映射" (先确认); 列表非空时不出现破坏性动作
  const emptied = Boolean(read?.mapping) && !list.length;
  const footer = (
    <>
      <Button type="button" variant="ghost" onClick={onClose}>
        取消
      </Button>
      {emptied ? (
        <Button type="button" variant="destructive" data-mapping-drop-ask onClick={() => setDropping(true)}>
          删除{WORD[scope.kind]}映射
        </Button>
      ) : (
        <Button type="button" disabled={!read || !list.length} onClick={() => void save()}>
          保存
        </Button>
      )}
    </>
  );
  const full = list.length >= MAPPING_BINDS_MAX;
  return (
    <KitOverlay
      open={open}
      onClose={onClose}
      title={dropping ? `删除${WORD[scope.kind]}映射?` : title}
      description={dropping ? DROP_NOTE[scope.kind] : read ? [line, RULE[scope.kind], "Agent 看得到全部工作区, 按任务自己挑"].filter(Boolean).join("。") : undefined}
      footer={dropping ? confirm : footer}
      testId="mapping-editor"
    >
      {err && <KitNotice tone="danger">{err}</KitNotice>}
      {dropping ? null : !conns ? (
        <KitLoading />
      ) : (
        <>
          <KitRowGroup empty={inherited ? `继承中: ${bindsLabel(inherited.mapping) ?? "上一层的工作区"}; 加了就是${WORD[scope.kind]}覆盖` : "还没有工作区"}>
            {list.map((b, i) => (
              <KitRow
                key={`${b.conn}/${b.ws}`}
                size="sm"
                title={b.host ? `${b.name} · ${b.host}` : b.name}
                sub={b.note}
                media={<FolderGit2 />}
                icon
                attrs={{ "data-mapping-bind": b.ws }}
                actions={
                  <Button type="button" variant="ghost" size="icon" aria-label={`移除 ${b.name}`} data-mapping-unbind onClick={() => setList(list.filter((_, j) => j !== i))}>
                    <X />
                  </Button>
                }
              />
            ))}
          </KitRowGroup>
          {!conns.length ? (
            <KitNotice tone="muted">你还没有可用的 hxoa 接入, 先在 资源 → hxoa 里接一台 (要管理令牌), 再回来选工作区</KitNotice>
          ) : full ? (
            <KitNotice tone="muted">{`最多 ${MAPPING_BINDS_MAX} 个工作区`}</KitNotice>
          ) : !adding ? (
            <Button type="button" variant="outline" className="self-start" data-mapping-add onClick={() => setAdding(true)}>
              <Plus />
              添加代码位置
            </Button>
          ) : (
            <section className="flex flex-col gap-2" data-mapping-adding>
              <h3 className="text-sm font-medium">添加代码位置</h3>
              <KitForm
                stack
                fields={
                  <>
                    <Field label="hxoa 接入" description="只列你自己接的">
                      <Select value={conn} onValueChange={setConn}>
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
                    <Field label="用途 (可选)" description="一句话, Agent 挑工作区时看">
                      <Input value={note} maxLength={WS_BIND_NOTE_MAX} placeholder="如: 主仓 / 跨仓规则" data-mapping-note onChange={(e) => setNote(e.target.value)} />
                    </Field>
                    <Field label="工作区" description="选中即加入上面的列表; 没开 workers 的选不了">
                      {!free ? (
                        <KitLoading />
                      ) : (
                        <Select value="" onValueChange={add} disabled={!free.length}>
                          <SelectTrigger className="w-full" data-mapping-ws>
                            <SelectValue placeholder={!free.length ? stateErr || "这台 hxoa 上没有可加的工作区" : "选一个工作区"} />
                          </SelectTrigger>
                          <SelectContent>
                            {free.map((w) => (
                              <SelectItem key={w.id} value={w.id}>
                                {w.name}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      )}
                    </Field>
                  </>
                }
                actions={
                  <Button type="button" variant="ghost" data-mapping-add-cancel onClick={() => (setAdding(false), setNote(""))}>
                    收起
                  </Button>
                }
              />
            </section>
          )}
        </>
      )}
    </KitOverlay>
  );
}

/** 一组 "工作区映射": 一行当前值, 能改的人点开编辑弹层; 不能改的只看。 */
export function MappingRow({ scope, title = MAPPING_TITLE, editable, onChanged }: { scope: MappingScope; title?: string; editable: boolean; onChanged?: () => void }) {
  const [read, setRead] = useState<MappingRead | null>(null);
  const [open, setOpen] = useState(false);
  const load = useCallback(() => void mappingRead(scope).then(setRead, () => setRead({ mapping: null, effective: null })), [scope]);
  useEffect(load, [load]);
  const changed = () => (load(), onChanged?.());
  const value = <span className="max-w-56 truncate text-sm text-muted-foreground">{read ? mappingLine(scope, read) : ""}</span>;
  return (
    <SettingsGroup title={title} icon={<FolderGit2 />}>
      <KitRow size="sm" lines={1} mark="ws-project-map" title={CODE_SITE_TEXT} sub={editable ? "可绑多个, 来自你的 hxoa 接入" : "群主与管理员可改"} value={value} onOpen={editable ? () => setOpen(true) : undefined} />
      {editable && <MappingEditor scope={scope} title={title} open={open} onClose={() => setOpen(false)} onChanged={changed} />}
    </SettingsGroup>
  );
}
