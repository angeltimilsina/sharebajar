import type { Metadata } from "next";
import { ProjectPage } from "@/components/creator/ProjectPage";

export const metadata: Metadata = { title: "Project — BAJAR" };

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return <ProjectPage slug={slug} />;
}
