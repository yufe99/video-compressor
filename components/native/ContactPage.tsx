import type { NativeRouteProps } from "./registry";
import { DocPage } from "./DocPage";
import { ContactForm } from "./ContactForm";
import { uiStringsFor } from "@/lib/ui-strings";

export default function ContactPage({ route, content, config }: NativeRouteProps) {
  const strings = uiStringsFor(config.language ?? "en");
  return (
    <DocPage route={route} content={content} config={config} before={<ContactForm strings={strings} />} />
  );
}
