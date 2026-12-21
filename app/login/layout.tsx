import type { Metadata } from "next";
import { ORG_NAME } from "@/lib/config";

export const metadata: Metadata = {
  title: `Sign In | ${ORG_NAME}`,
  robots: { index: false, follow: false },
};

export default function LoginLayout({ children }: { children: React.ReactNode }) {
  return children;
}
