// Docker 页 (#206) 的 compose 与详情: 从容器标签认出 compose 项目, 读它的配置文件 (只读标签里写着的, 不收页面给的路径), 整理 inspect。
// 文件以安装探针的用户权限读取; 读不到 (不存在, 没权限, 太大, 不是文件) 给出原因而不是失败整个请求。
import { readFile, stat } from "node:fs/promises";
import { isAbsolute, resolve } from "node:path";

export const LABEL_PROJECT = "com.docker.compose.project";
export const LABEL_WORKDIR = "com.docker.compose.project.working_dir";
export const LABEL_FILES = "com.docker.compose.project.config_files";
export const LABEL_SERVICE = "com.docker.compose.service";
// 与 protocol DK_COMPOSE_MAX_BYTES / DK_COMPOSE_MAX_FILES 同值
export const COMPOSE_MAX_BYTES = 64 * 1024;
export const COMPOSE_MAX_FILES = 8;
const KB = 1024;

// 标签 → 项目, 服务, 工作目录, 配置文件 (逗号分隔; 相对路径按工作目录补全)
export function composeOf(labels = {}) {
  const project = labels[LABEL_PROJECT];
  if (!project) return {};
  const workdir = labels[LABEL_WORKDIR] || undefined;
  const files = (labels[LABEL_FILES] ?? "")
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => (isAbsolute(p) || !workdir ? p : resolve(workdir, p)));
  return {
    project,
    ...(labels[LABEL_SERVICE] ? { service: labels[LABEL_SERVICE] } : {}),
    ...(workdir ? { workdir } : {}),
    ...(files.length ? { configFiles: [...new Set(files)].slice(0, COMPOSE_MAX_FILES) } : {}),
  };
}

function readErr(e) {
  if (e?.code === "ENOENT") return "文件不存在 (可能已移动或删除)";
  if (e?.code === "EACCES" || e?.code === "EPERM") return "没有权限读取: 探针以安装用户的权限运行";
  if (e?.code === "EISDIR") return "这是目录, 不是文件";
  return e?.message ?? String(e);
}

// 读一个文件: 太大或不是普通文件都不读内容
export async function readCompose(path) {
  try {
    const st = await stat(path);
    if (!st.isFile()) return { path, err: "不是普通文件" };
    if (st.size > COMPOSE_MAX_BYTES) return { path, err: `文件有 ${Math.ceil(st.size / KB)} KB, 超过 ${COMPOSE_MAX_BYTES / KB} KB 不显示` };
    return { path, text: await readFile(path, "utf8") };
  } catch (e) {
    return { path, err: readErr(e) };
  }
}

// 一个项目的配置文件: 汇总这个项目全部容器的标签 (各服务通常相同, 也可能不同)
export async function composeFiles(containers, project) {
  const paths = [];
  for (const c of containers) {
    const info = composeOf(c.Labels ?? {});
    if (info.project === project) paths.push(...(info.configFiles ?? []));
  }
  const uniq = [...new Set(paths)].slice(0, COMPOSE_MAX_FILES);
  return Promise.all(uniq.map(readCompose));
}

// Engine API 的 /containers/<id>/json → 详情页要的字段
export function toInspect(j) {
  const restart = j?.HostConfig?.RestartPolicy;
  const nets = j?.NetworkSettings?.Networks ?? {};
  return {
    env: Array.isArray(j?.Config?.Env) ? j.Config.Env : [],
    ...(restart?.Name ? { restart: restart.MaximumRetryCount ? `${restart.Name}:${restart.MaximumRetryCount}` : restart.Name } : {}),
    networks: Object.entries(nets).map(([name, n]) => ({ name, ...(n?.IPAddress ? { ip: n.IPAddress } : {}) })),
    ...(j?.State?.StartedAt && !j.State.StartedAt.startsWith("0001-") ? { started: j.State.StartedAt } : {}),
    ...(j?.State?.Health?.Status ? { health: j.State.Health.Status } : {}),
  };
}
