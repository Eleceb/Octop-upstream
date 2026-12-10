import { describe, expect, it } from "vitest";
import type { ChatMessage } from "../pages/Chat/hooks/useChat";
import type { AssistantTurnSplit } from "../pages/Chat/utils/messageContent";
import { collectTurnToolMedia } from "./collectTurnToolMedia";

function makeToolMessage(partial: {
  id: string;
  name: string;
  arguments?: string;
  output?: string;
  attachments?: ChatMessage["attachments"];
}): ChatMessage {
  return {
    id: partial.id,
    role: "assistant",
    content: "",
    timestamp: 1,
    toolData: {
      name: partial.name,
      arguments: partial.arguments,
      output: partial.output,
    },
    attachments: partial.attachments,
  };
}

function makeSplit(tools: ChatMessage[]): AssistantTurnSplit {
  return {
    tools,
    thinkings: [],
    processSteps: tools.map((message) => ({ kind: "tool", message })),
    answerMessage: null,
  };
}

describe("collectTurnToolMedia", () => {
  it("does not surface old image paths from directory listing or file read tools", () => {
    const split = makeSplit([
      makeToolMessage({
        id: "t-ls",
        name: "ls",
        arguments: JSON.stringify({ path: "inbound" }),
        output: [
          "/Users/alice/.octop/agents/A1/inbound/1795000000_old_runner.png",
          "/Users/alice/.octop/agents/A1/inbound/1795770023_invoice.pdf",
        ].join("\n"),
      }),
      makeToolMessage({
        id: "t-exec",
        name: "execute",
        arguments: JSON.stringify({ command: "ls -la inbound/" }),
        output:
          "file: /Users/alice/.octop/agents/A1/outbound/1794000000_old_chart.png",
      }),
      makeToolMessage({
        id: "t-read",
        name: "read_file",
        arguments: JSON.stringify({
          file_path:
            "/Users/alice/.octop/agents/A1/inbound/1795000000_old_runner.png",
        }),
        output: "Binary image inspected.",
      }),
      makeToolMessage({
        id: "t-browser",
        name: "browser_use",
        arguments: JSON.stringify({ action: "screenshot" }),
        output: JSON.stringify({
          type: "image",
          source: {
            type: "url",
            url: "file:///Users/alice/.octop/agents/A1/outbound/browser.png",
            media_type: "image/png",
          },
          filename: "browser.png",
        }),
      }),
    ]);

    const media = collectTurnToolMedia(split, "A1");
    expect(media.images).toEqual([]);
    expect(media.videos).toEqual([]);
    expect(media.files).toEqual([]);
  });

  it("still surfaces media from delivery tools and octop_delivery markers", () => {
    const split = makeSplit([
      makeToolMessage({
        id: "t-send",
        name: "send_file_to_user",
        arguments: JSON.stringify({
          file_path: "outbound/invoice-summary.png",
        }),
        output: "Sent file",
      }),
      makeToolMessage({
        id: "t-shot",
        name: "desktop_screenshot",
        output:
          "Screenshot saved to /Users/alice/.octop/agents/A1/outbound/screen.png",
      }),
      makeToolMessage({
        id: "t-acp",
        name: "mcp/custom_acp_title",
        output: JSON.stringify({
          type: "image",
          octop_delivery: "send_file_to_user",
          source: {
            type: "url",
            url: "file:///Users/alice/.octop/agents/A1/outbound/acp.png",
            media_type: "image/png",
          },
          filename: "acp.png",
        }),
      }),
    ]);

    const media = collectTurnToolMedia(split, "A1");
    expect(media.images.map((item) => item.filename)).toEqual([
      "invoice-summary.png",
      "screen.png",
      "acp.png",
    ]);
  });

  // Tool outputs as recorded from a real "generate an image" turn: the same
  // file comes back from generate_image and again from send_file_to_user, with
  // different URLs.
  const generated = "image-20261210T022103Z-f2b75cb71f91.jpg";
  const generateImage = (id: string, name = generated) =>
    makeToolMessage({
      id,
      name: "generate_image",
      arguments: "{}",
      output: JSON.stringify({
        schema_version: 1,
        type: "image_gen_tool_result",
        tool: "generate_image",
        status: "completed",
        is_error: false,
        message: "Generated 1 image artifact(s).",
        images: [
          {
            localPath: `/Users/alice/.octop/agents/A1/generated/images/${name}`,
            path: `generated/images/${name}`,
            mediaType: "image/jpeg",
            sizeBytes: 736073,
          },
        ],
      }),
    });
  const sendFile = (id: string, name = generated) => {
    const preview = `/api/agents/A1/media/preview?source=file%3A%2F%2F%2FUsers%2Falice%2F.octop%2Fagents%2FA1%2Fgenerated%2Fimages%2F${name}&mime_type=image%2Fjpeg`;
    return makeToolMessage({
      id,
      name: "send_file_to_user",
      arguments: "{}",
      output: JSON.stringify({
        type: "image",
        source: { type: "url", url: preview, media_type: "image/jpeg" },
        filename: name,
        preview_url: preview,
      }),
    });
  };

  it("shows a generated image once when it is also sent to the user", () => {
    const media = collectTurnToolMedia(
      makeSplit([generateImage("t-gen"), sendFile("t-send")]),
      "A1",
    );
    expect(media.images).toHaveLength(1);
  });

  it("shows an image once when it also arrives as a streamed attachment", () => {
    // While a reply streams, the same file can arrive both in the tool output
    // and as an "attachment" event added to that same tool message.
    const streaming = generateImage("t-gen");
    streaming.attachments = [
      {
        url: `/api/agents/A1/media/preview?source=file%3A%2F%2F%2FUsers%2Falice%2F.octop%2Fagents%2FA1%2Fgenerated%2Fimages%2F${generated}&mime_type=image%2Fjpeg`,
        kind: "image",
        filename: generated,
      },
    ];
    const media = collectTurnToolMedia(makeSplit([streaming]), "A1");
    expect(media.images).toHaveLength(1);
  });

  it("keeps different files that share a name", () => {
    const outbound = makeToolMessage({
      id: "t-send-outbound",
      name: "send_file_to_user",
      arguments: "{}",
      output: JSON.stringify({
        type: "image",
        source: {
          type: "url",
          url: `file:///Users/alice/.octop/agents/A1/outbound/${generated}`,
          media_type: "image/jpeg",
        },
        filename: generated,
      }),
    });
    const media = collectTurnToolMedia(
      makeSplit([generateImage("t-gen"), outbound]),
      "A1",
    );
    expect(media.images).toHaveLength(2);
  });

  it("keeps different images in the same turn", () => {
    const media = collectTurnToolMedia(
      makeSplit([
        generateImage("t-gen-1"),
        sendFile("t-send-1"),
        generateImage("t-gen-2", "image-other.jpg"),
        sendFile("t-send-2", "image-other.jpg"),
      ]),
      "A1",
    );
    expect(media.images).toHaveLength(2);
  });
});
