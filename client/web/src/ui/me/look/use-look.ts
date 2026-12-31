import type { ResolvedTheme, ThemeMode } from "@hx-aioa/protocol";
import { useTheme } from "@hx/ui/theme";
import { useMemo } from "react";
import { useAppearance, useThemeCatalog, type Appearance } from "../../../core/appearance";
import type { ThemeCatalog } from "../../../core/theme-root";
import { resolvedFor } from "../../../core/theme-look";

export type LookState = { user: Appearance; catalog: ThemeCatalog; mode: ThemeMode; r: ResolvedTheme };

/** 外观页各区块共用: 本机外观, 已启用主题, 当前明暗与这一明暗的合成结果 (切点 ui.theme.resolve 的 core:)。 */
export function useLook(): LookState {
  const user = useAppearance();
  const catalog = useThemeCatalog();
  const mode: ThemeMode = useTheme().resolved;
  const r = useMemo(() => resolvedFor(user, mode, catalog), [user, mode, catalog]);
  return { user, catalog, mode, r };
}
