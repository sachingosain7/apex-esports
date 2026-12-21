import type { Metadata } from "next";
import { ORG_NAME } from "@/lib/config";

export const metadata: Metadata = {
  title: `Admin Console | ${ORG_NAME}`,
  robots: { index: false, follow: false },
};

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return children;
}
