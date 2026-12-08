import DocketsOnlyShell from "@/components/dockets/DocketsOnlyShell";

export default function DocketsLayout({ children }: { children: React.ReactNode }) {
  return <DocketsOnlyShell>{children}</DocketsOnlyShell>;
}
