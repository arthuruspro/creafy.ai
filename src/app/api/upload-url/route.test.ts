import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { NextRequest } from "next/server";
import { installFetch, type FetchCall } from "../../../test/fetch-mock.ts";

process.env.SUPABASE_URL = "https://example.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-key";

const { OPTIONS, POST } = await import("./route.ts");

let restore = () => {};
afterEach(() => restore());

function post(body: unknown, token = "jwt") {
  return new NextRequest("http://localhost/api/upload-url", {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });
}

function mockUpload(userId = "user-1") {
  const installed = installFetch((call: FetchCall) => {
    if (call.url.endsWith("/auth/v1/user")) return { body: { id: userId } };
    if (call.url.includes("/object/upload/sign/")) {
      return { body: { url: "/object/upload/sign/creafy-uploads/file?token=up-token", token: "up-token" } };
    }
    return { status: 500, body: { error: "unexpected" } };
  });
  restore = installed.restore;
  return installed;
}

describe("POST /api/upload-url", { concurrency: 1 }, () => {
  test("accepts person_image and product_image with the same image limits as face_image", async () => {
    for (const [kind, contentType, extension] of [
      ["person_image", "image/jpeg", "jpg"],
      ["product_image", "image/png", "png"],
      ["product_image", "image/webp", "webp"],
      ["face_image", "image/jpeg", "jpg"],
    ] as const) {
      const installed = mockUpload();
      const res = await POST(post({ kind, contentType, fileSize: 10 * 1024 * 1024 }));
      const body = await res.json();
      assert.equal(res.status, 200, kind);
      assert.equal(res.headers.get("access-control-allow-origin"), "https://app.creafy.ai");
      assert.match(body.path, new RegExp(`^user-1/${kind}-[0-9a-f-]+\\.${extension}$`));
      assert.equal(body.token, "up-token");
      assert.equal(
        body.signedUrl,
        "https://example.supabase.co/storage/v1/object/upload/sign/creafy-uploads/file?token=up-token",
      );
      const sign = installed.calls.find((call) => call.url.includes("/object/upload/sign/"));
      assert.ok(sign?.url.includes(encodeURIComponent(body.path.split("/")[1])));
      installed.restore();
    }
  });

  test("normalizes a content type with parameters", async () => {
    mockUpload();
    const res = await POST(post({ kind: "person_image", contentType: "image/png; charset=binary", fileSize: 100 }));
    const body = await res.json();
    assert.equal(res.status, 200);
    assert.match(body.path, /\.png$/);
  });

  test("rejects an unknown kind, a video type, and a file over 10 MB", async () => {
    mockUpload();
    const unknown = await POST(post({ kind: "document", contentType: "image/png", fileSize: 100 }));
    assert.equal(unknown.status, 400);
    assert.match((await unknown.json()).error, /person_image/);

    mockUpload();
    const audio = await POST(post({ kind: "audio", contentType: "audio/mpeg", fileSize: 1000 }));
    const audioBody = await audio.json();
    assert.equal(audio.status, 200);
    assert.match(audioBody.path, /^user-1\/audio-[0-9a-f-]+\.mp3$/);

    const videoType = await POST(post({ kind: "product_image", contentType: "video/mp4", fileSize: 100 }));
    assert.equal(videoType.status, 400);
    assert.equal((await videoType.json()).error, "Unsupported content type");

    const tooBig = await POST(post({ kind: "person_image", contentType: "image/jpeg", fileSize: 10 * 1024 * 1024 + 1 }));
    assert.equal(tooBig.status, 400);
    assert.equal((await tooBig.json()).error, "File must be 10 MB or smaller");
  });

  test("rejects a missing token", async () => {
    mockUpload();
    const req = new NextRequest("http://localhost/api/upload-url", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind: "person_image", contentType: "image/jpeg", fileSize: 100 }),
    });
    const res = await POST(req);
    assert.equal(res.status, 401);
  });

  test("OPTIONS allows the app origin", async () => {
    const res = await OPTIONS();
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("access-control-allow-origin"), "https://app.creafy.ai");
    assert.match(res.headers.get("access-control-allow-methods") || "", /POST/);
  });
});
