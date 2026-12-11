import assert from "node:assert/strict";
import crypto from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import vm from "node:vm";

import ts from "typescript";

const require = createRequire(import.meta.url);

function loadCloudConvertModule() {
  const sourcePath = "lib/media/cloudconvert.ts";
  const transpiled = ts.transpileModule(readFileSync(sourcePath, "utf8"), {
    compilerOptions: {
      esModuleInterop: true,
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
    fileName: sourcePath,
  }).outputText;
  const mod = { exports: {} };

  vm.runInNewContext(transpiled, {
    Buffer,
    URL,
    console,
    exports: mod.exports,
    module: mod,
    process,
    require(spec) {
      if (spec === "server-only") return {};
      if (spec === "node:crypto") return require("node:crypto");
      if (spec === "@/lib/supabase") return { createSupabaseAdminClient: () => ({}) };
      if (spec === "./cloudconvert-payload") return { buildCloudConvertMediaJobPayload: () => ({}) };
      if (spec === "./r2") return {};
      throw new Error(`Unexpected import: ${spec}`);
    },
  });

  return mod.exports;
}

test("verifyCloudConvertWebhookSignature fails closed when secret is unset and never throws on length mismatch", () => {
  const { verifyCloudConvertWebhookSignature } = loadCloudConvertModule();
  const previousSecret = process.env.CLOUDCONVERT_WEBHOOK_SECRET;

  try {
    delete process.env.CLOUDCONVERT_WEBHOOK_SECRET;
    assert.equal(
      verifyCloudConvertWebhookSignature({
        body: '{"event":"job.finished"}',
        signature: "abc",
      }),
      false,
    );

    const secret = "webhook-secret-value";
    process.env.CLOUDCONVERT_WEBHOOK_SECRET = secret;
    const body = '{"event":"job.finished"}';
    const validSignature = crypto
      .createHmac("sha256", secret)
      .update(body)
      .digest("hex");

    assert.equal(
      verifyCloudConvertWebhookSignature({ body, signature: validSignature }),
      true,
    );
    assert.equal(
      verifyCloudConvertWebhookSignature({ body, signature: "short" }),
      false,
    );
    assert.equal(
      verifyCloudConvertWebhookSignature({ body, signature: null }),
      false,
    );
  } finally {
    if (previousSecret === undefined) {
      delete process.env.CLOUDCONVERT_WEBHOOK_SECRET;
    } else {
      process.env.CLOUDCONVERT_WEBHOOK_SECRET = previousSecret;
    }
  }
});
