import type { Metadata } from "next";
import { Suspense } from "react";
import { connection } from "next/server";
import { getBaseDb } from "@/lib/db/client";
import { publicBoard } from "@/lib/services/menu-boards";
import { BoardView } from "./board-view";

export const metadata: Metadata = { title: "Menu", robots: { index: false, follow: false }, referrer: "no-referrer" };

async function View({ params }: { params: Promise<{ token: string }> }) {
  await connection();
  const { token } = await params;
  const b = await publicBoard(await getBaseDb(), token);
  if (!b) return <div className="flex h-dvh items-center justify-center bg-fg text-bg"><p className="text-4xl">This menu board is off</p></div>;
  return <BoardView token={token} initial={b} />;
}

export default function BoardPage(props: { params: Promise<{ token: string }> }) {
  return <main id="main"><Suspense fallback={<div className="h-dvh bg-fg" />}><View {...props} /></Suspense></main>;
}
