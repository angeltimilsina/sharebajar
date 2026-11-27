import type { Metadata } from "next";
import { CreatorStudio } from "@/components/creator/CreatorStudio";

export const metadata: Metadata = { title: "Creator Studio — create, fund and launch on BAJAR", description: "Create a project, design tokenomics, open transparent community pools with milestone escrow, and launch tokens across chains.", alternates: { canonical: "/create" } };

export default function Page() { return <CreatorStudio />; }
