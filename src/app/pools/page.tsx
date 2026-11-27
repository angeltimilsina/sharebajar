import type { Metadata } from "next";
import { PoolsExplorer } from "@/components/creator/PoolsExplorer";

export const metadata: Metadata = { title: "Community pools — BAJAR", description: "Transparent, milestone-based community pools: every pool is an escrow contract with independent signers and refund rules.", alternates: { canonical: "/pools" } };

export default function Page() { return <PoolsExplorer />; }
