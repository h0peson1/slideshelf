"use client";

export function SlideActionButtons({ slideId }: { slideId: string }) {
  function handleAccess(mode: "view" | "download") {
    const openUrl = `/api/slides/open?id=${encodeURIComponent(slideId)}&mode=${mode}`;

    if (mode === "view") {
      window.open(openUrl, "_blank", "noopener,noreferrer");
    } else {
      const link = document.createElement("a");
      link.href = openUrl;
      link.rel = "noopener noreferrer";
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    }
  }

  return (
    <div className="flex flex-col gap-2 sm:flex-row">
      <button
        type="button"
        onClick={() => handleAccess("view")}
        className="btn-secondary !min-h-10 !px-3 !text-sm"
      >
        Open
      </button>
      <button
        type="button"
        onClick={() => handleAccess("download")}
        className="btn-primary !min-h-10 !px-3 !text-sm !shadow-none"
      >
        Download
      </button>
    </div>
  );
}
