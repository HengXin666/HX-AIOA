import { CTX_PRODUCTS, type CtxProduct } from "@hx-aioa/protocol";
import { RadioGroup, RadioGroupCard } from "@hx/ui/ui/radio-group";
import { KitAvatar } from "../../kit";
import { PRODUCT_INFO } from "./ctx-model";

/** 产品头像: 认得的画品牌字形, 其他 Agent 是中性人形。 */
export function ProductFace({ product, size = "sm" }: { product: CtxProduct; size?: "sm" | "lg" }) {
  return <KitAvatar face={{ kind: "agent", brand: PRODUCT_INFO[product].title }} name={PRODUCT_INFO[product].title} size={size} />;
}

/** 颁发第一步: 接入什么 (#413), 一张卡一个产品。 */
export function ProductPicker({ value, onChange, invalid }: { value: CtxProduct | null; onChange: (p: CtxProduct) => void; invalid?: boolean }) {
  return (
    <RadioGroup value={value ?? ""} onValueChange={(v) => onChange(v as CtxProduct)} aria-invalid={invalid} className="grid grid-cols-3 gap-2">
      {CTX_PRODUCTS.map((p) => (
        <RadioGroupCard
          key={p}
          value={p}
          title={
            <span className="flex items-center gap-2" data-ctx-product={p}>
              <ProductFace product={p} />
              {PRODUCT_INFO[p].title}
            </span>
          }
          description={PRODUCT_INFO[p].hint}
        />
      ))}
    </RadioGroup>
  );
}
