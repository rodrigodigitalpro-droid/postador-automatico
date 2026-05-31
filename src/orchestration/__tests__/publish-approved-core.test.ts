import { describe, it, expect, vi } from "vitest";
import {
  buildFullCaption,
  publishApprovedPublication,
  type MetaPublisher,
  type PublishablePublication,
} from "../publish-approved-core.js";

function makeClient(): MetaPublisher {
  return {
    publishImage: vi.fn(async () => "media-img"),
    publishCarousel: vi.fn(async () => "media-car"),
    publishReel: vi.fn(async () => "media-reel"),
  };
}

describe("buildFullCaption", () => {
  it("caption + \\n\\n + hashtags (espelha publish-task)", () => {
    expect(buildFullCaption("Olá", "#a #b")).toBe("Olá\n\n#a #b");
  });

  it("sem hashtags → só caption", () => {
    expect(buildFullCaption("Olá", null)).toBe("Olá");
    expect(buildFullCaption("Olá", "  ")).toBe("Olá");
  });
});

describe("publishApprovedPublication", () => {
  it("image → publishImage com caption final", async () => {
    const client = makeClient();
    const pub: PublishablePublication = {
      id: "1",
      format: "image",
      caption: "cap",
      hashtags: "#a #b",
      mediaUrl: "https://r2/img.png",
      mediaUrls: null,
    };

    const id = await publishApprovedPublication(pub, client);
    expect(id).toBe("media-img");
    expect(client.publishImage).toHaveBeenCalledWith(
      "https://r2/img.png",
      "cap\n\n#a #b"
    );
  });

  it("carousel → parseia mediaUrls JSON e chama publishCarousel", async () => {
    const client = makeClient();
    const pub: PublishablePublication = {
      id: "2",
      format: "carousel",
      caption: "cap",
      hashtags: "#a",
      mediaUrl: null,
      mediaUrls: JSON.stringify(["https://r2/1.png", "https://r2/2.png"]),
    };

    const id = await publishApprovedPublication(pub, client);
    expect(id).toBe("media-car");
    expect(client.publishCarousel).toHaveBeenCalledWith(
      ["https://r2/1.png", "https://r2/2.png"],
      "cap\n\n#a"
    );
  });

  it("reel → publishReel", async () => {
    const client = makeClient();
    const pub: PublishablePublication = {
      id: "3",
      format: "reel",
      caption: "cap",
      hashtags: null,
      mediaUrl: "https://r2/vid.mp4",
      mediaUrls: null,
    };

    const id = await publishApprovedPublication(pub, client);
    expect(id).toBe("media-reel");
    expect(client.publishReel).toHaveBeenCalledWith("https://r2/vid.mp4", "cap");
  });

  it("image sem mediaUrl → erro", async () => {
    const client = makeClient();
    const pub: PublishablePublication = {
      id: "4",
      format: "image",
      caption: "cap",
      hashtags: null,
      mediaUrl: null,
      mediaUrls: null,
    };
    await expect(publishApprovedPublication(pub, client)).rejects.toThrow(
      /sem mediaUrl/
    );
  });

  it("carousel com menos de 2 urls → erro", async () => {
    const client = makeClient();
    const pub: PublishablePublication = {
      id: "5",
      format: "carousel",
      caption: "cap",
      hashtags: null,
      mediaUrl: null,
      mediaUrls: JSON.stringify(["https://r2/only.png"]),
    };
    await expect(publishApprovedPublication(pub, client)).rejects.toThrow(
      /pelo menos 2/
    );
  });

  it("formato desconhecido → erro", async () => {
    const client = makeClient();
    const pub: PublishablePublication = {
      id: "6",
      format: "story",
      caption: "cap",
      hashtags: null,
      mediaUrl: "https://r2/x.png",
      mediaUrls: null,
    };
    await expect(publishApprovedPublication(pub, client)).rejects.toThrow(
      /formato desconhecido/
    );
  });
});
