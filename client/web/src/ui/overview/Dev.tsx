import {
  localTimeZone,
  PATH_GITHUB_ACTIVITY,
  PATH_GITHUB_BRANCHES,
  PATH_GITHUB_DAILY,
  PATH_GITHUB_HEATMAP,
  PATH_GITHUB_REPOS,
  PATH_GITHUB_TREND,
  type GithubActivityResult,
  type GithubBranchesResult,
  type GithubDailyResult,
  type GithubHeatmap,
  type GithubReposResult,
  type GithubTrendResult,
} from "@hx-aioa/protocol";
import { FolderGit2 } from "lucide-react";
import { useState } from "react";
import { api } from "../../core/auth";
import { ghApi } from "../../core/gh-direct";
import { useOnce } from "../resources/useOnce";
import { Trend } from "./DevTrend";
import { Branches } from "./gh/Branches";
import { Footprint } from "./gh/Footprint";
import { Heat } from "./gh/Heat";
import { Repos } from "./gh/Repos";
import { Today } from "./gh/Today";
import { KitQuiet } from "../kit";
import { RepoBars } from "./RepoBars";

const NOT_ENABLED = [403, 404];
const tzMin = () => -new Date().getTimezoneOffset();
const startOfToday = () => new Date(new Date().setHours(0, 0, 0, 0)).getTime();

// GitHub 页看板 (#155 #167, #24355 恢复原版): 今天, 提交热力, 3D 全景, 走势, 未合入分支, 仓库, 足迹,
// 布局按电脑宽度排: 两两并排, 3D 全景与走势同一行
export function DevBoard() {
  // 选了仓库后整体重取
  const [rev, setRev] = useState(0);
  // 走势单独重取: 立即同步 / 重试之后 (#2074)
  const [trendRev, setTrendRev] = useState(0);
  const tz = encodeURIComponent(localTimeZone());
  const repos = useOnce(`gh-repos-${rev}`, () =>
    ghApi<GithubReposResult>(PATH_GITHUB_REPOS),
  );
  const daily = useOnce(`gh-daily-${rev}`, () =>
    ghApi<GithubDailyResult>(`${PATH_GITHUB_DAILY}?days=14&tz=${tzMin()}`),
  );
  const heat = useOnce(`gh-heat-${rev}`, () =>
    api<GithubHeatmap>(`${PATH_GITHUB_HEATMAP}?tz=${tz}`),
  );
  // 走势先直连 hxoad, 不行读 Hub 快照 (#2074)
  const trend = useOnce(`gh-trend-${rev}-${trendRev}`, () =>
    ghApi<GithubTrendResult>(`${PATH_GITHUB_TREND}?tz=${tz}`),
  );
  const act = useOnce("gh-act", () =>
    ghApi<GithubActivityResult>(
      `${PATH_GITHUB_ACTIVITY}?since=${startOfToday()}`,
    ),
  );
  const branches = useOnce(`gh-branches-${rev}`, () =>
    api<GithubBranchesResult>(PATH_GITHUB_BRANCHES),
  );
  const off = NOT_ENABLED.includes(repos.status);
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
      {off ? (
        <div className="lg:col-span-12">
          <KitQuiet icon={<FolderGit2 />}>
            GitHub 插件没有启用, 在 我的 → 插件 里启用后这里显示仓库, 提交与 PR
          </KitQuiet>
        </div>
      ) : (
        <>
          <Today
            repos={repos.data}
            daily={daily.data}
            act={act.data}
            className="lg:col-span-5"
          />
          <Heat first={heat.data} className="lg:col-span-7" />
          <RepoBars repos={repos.data?.repos ?? []} className="lg:col-span-6" />
          <Trend
            data={trend.data}
            className="lg:col-span-6"
            onSynced={() => setTrendRev((n) => n + 1)}
          />
          <Branches
            data={branches.data}
            error={branches.error}
            className="lg:col-span-6"
          />
          <Repos
            data={repos.data}
            branches={branches.data}
            onChanged={() => setRev((n) => n + 1)}
            className="lg:col-span-6"
          />
          <Footprint data={trend.data} className="lg:col-span-6" />
        </>
      )}
    </div>
  );
}
