import type { AnchorHTMLAttributes, MouseEvent, Ref } from "react";

// 站内跳转的唯一写法 (切点 ui.nav.link, #856): 真链接 <a href="#/...">, 左键在本页走, 中键 / Ctrl / Cmd / Shift 点与右键 "在新标签页打开" 交给浏览器
export const NAV_LINK_POINT = "ui.nav.link";
const BLANK = { target: "_blank", rel: "noopener noreferrer" } as const;

/** 本页打开的普通左键点击; 带修饰键或不是左键时浏览器自己开新标签页 / 新窗口, 页面不该再做跳转前的副作用。 */
export const plainClick = (e: MouseEvent): boolean => e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;

export type NavLinkProps = AnchorHTMLAttributes<HTMLAnchorElement> & {
  href: string;
  // 左键在本页打开前要做的事 (关弹层, 记已读); 中键与修饰键点不做
  onNav?: () => void;
  // 总在新标签页打开 (去另一个完整页面, 当前页不动)
  newTab?: boolean;
  ref?: Ref<HTMLAnchorElement>;
};

export function NavLink({ href, onNav, newTab, onClick, children, ...rest }: NavLinkProps) {
  return (
    <a
      href={href}
      {...(newTab ? BLANK : {})}
      data-point={NAV_LINK_POINT}
      onClick={(e) => {
        onClick?.(e);
        if (!e.defaultPrevented && !newTab && plainClick(e)) onNav?.();
      }}
      {...rest}
    >
      {children}
    </a>
  );
}
