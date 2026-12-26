// 可比结论 (#1736): 放进原来单行截断的文字位 (区块提示, 折叠摘要, 图表摘要) 时一句一行, 换行显示全, 不截成 "…"
export function QuantText({ lines, className = "" }: { lines: readonly string[]; className?: string }) {
  return (
    <span className={`block whitespace-normal ${className}`}>
      {lines.filter(Boolean).map((l, i) => (
        <span key={i} className="block">
          {l}
        </span>
      ))}
    </span>
  );
}
