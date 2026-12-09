import LegalPage from "./LegalPage";
import type { NativeRouteProps } from "./registry";

export default function PrivacyPage(props: NativeRouteProps) {
  return <LegalPage {...props} />;
}
