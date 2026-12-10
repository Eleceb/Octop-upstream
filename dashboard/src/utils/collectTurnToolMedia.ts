import type { ChatMessage } from "../pages/Chat/hooks/useChat";
import { canonicalizeDockFilePath } from "../pages/Chat/utils/dockFilePath";
import type { AssistantTurnSplit } from "../pages/Chat/utils/messageContent";
import {
  collectToolMediaFromToolData,
  toolDeliversMedia,
  workspacePathFromAccessUrl,
  type ToolMediaItem,
} from "./toolMediaBlocks";

export type TurnToolMedia = {
  images: ToolMediaItem[];
  videos: ToolMediaItem[];
  files: Array<{ url: string; filename?: string }>;
};

/**
 * Identify an image by the agent workspace file it points to. Tools describe
 * the same file with different URLs (``source=generated/...`` vs
 * ``source=file:///.../agents/<id>/generated/...``). Falls back to the URL
 * when no workspace path can be resolved.
 */
function imageKey(item: ToolMediaItem, agentId?: string | null): string {
  const path = workspacePathFromAccessUrl(item.url);
  const canonical = path ? canonicalizeDockFilePath(path, agentId) : "";
  return canonical ? `${agentId ?? ""}\0${canonical}` : item.url;
}

export function collectTurnToolMedia(
  split: AssistantTurnSplit,
  agentId?: string | null,
): TurnToolMedia {
  const images: ToolMediaItem[] = [];
  const videos: ToolMediaItem[] = [];
  const files: Array<{ url: string; filename?: string }> = [];
  const seenImages = new Set<string>();

  for (const msg of split?.tools ?? []) {
    const owner = msg.speakerAgentId?.trim() || agentId;
    const delivers = toolDeliversMedia(msg.toolData);
    if (!delivers && (!msg.attachments || msg.attachments.length === 0)) {
      continue;
    }
    const batch = collectToolMediaFromToolData(
      delivers ? msg.toolData : undefined,
      owner,
      msg.attachments,
    );
    // An image that is generated and then sent to the user appears once.
    for (const image of batch.images) {
      const key = imageKey(image, owner);
      if (seenImages.has(key)) continue;
      seenImages.add(key);
      images.push(image);
    }
    videos.push(...batch.videos);
    files.push(...batch.files);
  }

  return { images, videos, files };
}

export function collectMessageToolMedia(
  message: ChatMessage,
  agentId?: string | null,
): TurnToolMedia {
  return collectToolMediaFromToolData(
    message.toolData,
    agentId,
    message.attachments,
  );
}
