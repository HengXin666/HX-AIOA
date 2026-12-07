import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { ExternalLink } from "lucide-react";
import { useEffect, useState } from "react";
import { TXT_LOADING } from "../../core/constants";
import { KitBlock, KitFacts, KitNotice, KitQuiet } from "../kit";
import { errText } from "./parts";
import { PromptText } from "./PromptText";
import { REPO_HOW, repoFile, repoUrl, type RepoFile } from "./repo-prompts";

// 一份随仓库发布的提示词文件 (#313 P4): 只读, 标出仓库路径与怎么改
const MAX_LINES = 40;

function useText(file: RepoFile | undefined): { text?: string; error?: string } {
  const [state, setState] = useState<{ text?: string; error?: string }>({});
  useEffect(() => {
    if (!file) return;
    let live = true;
    setState({});
    file.load().then(
      (text) => live && setState({ text }),
      (e: unknown) => live && setState({ error: errText(e) }),
    );
    return () => {
      live = false;
    };
  }, [file]);
  return state;
}

export function RepoPrompt({ path }: { path: string }) {
  const file = repoFile(path);
  const { text, error } = useText(file);
  if (!file)
    return (
      <KitBlock title="仓库文件">
        <KitQuiet>{`仓库里没有 ${path}, 可能已改名或删掉; 回地图看看`}</KitQuiet>
      </KitBlock>
    );
  return (
    <KitBlock
      title={path}
      hint={file.group.reader}
      action={
        <Badge variant="outline" dot="muted">
          {REPO_HOW}
        </Badge>
      }
    >
      <KitFacts
        items={[
          { label: "分组", value: file.group.title },
          { label: "仓库路径", value: path },
        ]}
      />
      <KitNotice
        tone="primary"
        title={`这份不在本页改: ${REPO_HOW}`}
        action={
          <Button size="sm" variant="outline" asChild>
            <a href={repoUrl(path)} target="_blank" rel="noreferrer">
              <ExternalLink />
              GitHub 上 main 的版本
            </a>
          </Button>
        }
      >
        {`${file.group.how}。这里显示的是当前部署打包时的内容。`}
      </KitNotice>
      {text !== undefined ? <PromptText text={text} label={path} maxLines={MAX_LINES} /> : error ? <KitNotice tone="danger">{error}</KitNotice> : <KitQuiet>{TXT_LOADING}</KitQuiet>}
    </KitBlock>
  );
}
