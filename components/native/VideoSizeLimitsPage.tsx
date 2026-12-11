import type { NativeRouteProps } from "./registry";
import { DocPage } from "./DocPage";

export default function VideoSizeLimitsPage({ route, content, config }: NativeRouteProps) {
  return <DocPage route={route} content={content} config={config} />;
}
