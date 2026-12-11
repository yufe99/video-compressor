import type { NativeRouteProps } from "./registry";
import { DocPage } from "./DocPage";

export default function PrivacyPage({ route, content, config }: NativeRouteProps) {
  return <DocPage route={route} content={content} config={config} />;
}
