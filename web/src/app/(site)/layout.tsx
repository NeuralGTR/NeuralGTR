import { SiteFooter, SiteHeader } from "@/components/site/shell";
import "@/components/site/site.css";

/** The website's pages (/, /how-it-works, /products/…, /compare, …): one header and footer around each. */
export default function SiteLayout({ children }: LayoutProps<"/">) {
  return (
    <div className="site flex min-h-dvh flex-col overflow-x-clip">
      <SiteHeader />
      <main className="flex flex-1 flex-col">{children}</main>
      <SiteFooter />
    </div>
  );
}
