import type { Metadata } from "next";
import DashboardClient from "./DashboardClient";

export const metadata: Metadata = {
  title: "Dashboard • HVAC AI Inbox",
  description: "Review threads and send AI follow-ups.",
};

export default function DashboardPage() {
  return <DashboardClient />;
}
