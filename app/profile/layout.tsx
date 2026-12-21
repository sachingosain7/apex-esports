import type { Metadata } from "next";
import { ORG_NAME } from "@/lib/config";

export const metadata: Metadata = {
  title: `My Profile & Wallet | ${ORG_NAME}`,
  robots: { index: false, follow: false },
};

export default function ProfileLayout({ children }: { children: React.ReactNode }) {
  return children;
}
