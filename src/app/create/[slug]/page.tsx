import { Suspense } from "react";
import type { Metadata } from "next";
import { CreatorDashboard } from "@/components/creator/CreatorDashboard";

export const metadata: Metadata = { title: "Creator dashboard — BAJAR", robots: { index: false } };

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return <Suspense><CreatorDashboard slug={slug} /></Suspense>;
}
