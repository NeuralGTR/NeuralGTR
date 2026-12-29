"use client";

import type { ComponentType } from "react";

import {
  BoltIcon,
  BookIcon,
  BulbIcon,
  CanvasIcon,
  ChartIcon,
  ChatBubbleIcon,
  CodeIcon,
  FlagIcon,
  FolderIcon,
  GlobeIcon,
  HeartIcon,
  ImageIcon,
  ScaleIcon,
  ShieldIcon,
  SparkleIcon,
  TerminalIcon,
} from "@/components/ui/icons";
import { PROJECT_COLORS, type ProjectColorId, type ProjectIconId } from "@/lib/chat/project-look";
import type { Project } from "@/types/chat";

export const PROJECT_ICON_COMPONENTS: Record<ProjectIconId, ComponentType<{ size?: number; className?: string }>> = {
  folder: FolderIcon,
  book: BookIcon,
  code: CodeIcon,
  bulb: BulbIcon,
  chat: ChatBubbleIcon,
  chart: ChartIcon,
  canvas: CanvasIcon,
  globe: GlobeIcon,
  image: ImageIcon,
  terminal: TerminalIcon,
  sparkle: SparkleIcon,
  heart: HeartIcon,
  flag: FlagIcon,
  shield: ShieldIcon,
  scale: ScaleIcon,
  bolt: BoltIcon,
};

/** A project's icon on a flat, faint tint of its colour; a plain grey folder until one is chosen. */
export function ProjectTile({
  icon,
  color,
  size = 40,
  className = "",
}: {
  icon?: ProjectIconId;
  color?: ProjectColorId;
  size?: number;
  className?: string;
}) {
  const Icon = PROJECT_ICON_COMPONENTS[icon ?? "folder"];
  const ink = color ? PROJECT_COLORS[color] : undefined;
  return (
    <span
      aria-hidden
      className={`flex shrink-0 items-center justify-center border ${ink ? "border-transparent" : "border-border bg-surface text-muted"} ${className}`}
      style={{
        width: size,
        height: size,
        borderRadius: Math.round(size * 0.28),
        ...(ink ? { color: ink, background: `color-mix(in srgb, ${ink} 16%, transparent)` } : {}),
      }}
    >
      <Icon size={Math.round(size * 0.45)} />
    </span>
  );
}

/** The small icon beside a project's name (sidebar, menus): its icon in its colour, no tile. */
export function ProjectGlyph({ project, size = 16, className = "" }: { project: Pick<Project, "icon" | "color">; size?: number; className?: string }) {
  const Icon = PROJECT_ICON_COMPONENTS[project.icon ?? "folder"];
  return (
    <span className={className} style={project.color ? { color: PROJECT_COLORS[project.color] } : undefined}>
      <Icon size={size} />
    </span>
  );
}
