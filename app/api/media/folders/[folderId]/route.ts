import { NextResponse, type NextRequest } from "next/server";

import {
  deleteMediaFolder,
  MediaAssetError,
  renameMediaFolder,
} from "@/lib/media/assets";

type RouteContext = {
  params: Promise<{
    folderId: string;
  }>;
};

export async function PATCH(request: NextRequest, context: RouteContext) {
  const { folderId } = await context.params;

  try {
    const body = (await request.json()) as {
      name?: unknown;
    };

    if (typeof body.name !== "string") {
      return NextResponse.json(
        { error: "Folder name is required." },
        { status: 400 },
      );
    }

    const folder = await renameMediaFolder({
      folderId,
      name: body.name,
    });

    return NextResponse.json({ folder });
  } catch (error) {
    if (error instanceof MediaAssetError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }

    console.error("[media-folders:rename]", error);

    return NextResponse.json(
      { error: "Media folder could not be renamed." },
      { status: 500 },
    );
  }
}

export async function DELETE(request: NextRequest, context: RouteContext) {
  const { folderId } = await context.params;
  const modeParam = request.nextUrl.searchParams.get("mode") ?? "keep-assets";

  if (modeParam !== "keep-assets" && modeParam !== "delete-assets") {
    return NextResponse.json(
      { error: "Unsupported folder delete mode." },
      { status: 400 },
    );
  }

  try {
    const result = await deleteMediaFolder({
      folderId,
      mode: modeParam,
    });

    return NextResponse.json({
      deletedAssetCount: result.deletedAssetCount,
      folderId: result.folderId,
      ok: true,
    });
  } catch (error) {
    if (error instanceof MediaAssetError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }

    console.error("[media-folders:delete]", error);

    return NextResponse.json(
      { error: "Media folder could not be deleted." },
      { status: 500 },
    );
  }
}
