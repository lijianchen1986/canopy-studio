import {
  Download,
  ExternalLink,
  FileText,
  Image as ImageIcon,
  Music,
} from "lucide-react";
import type { TimelineAsset } from "@canopy-studio/contracts";
import { assetUrl } from "./api";
import { useI18n } from "./i18n";

function formatBytes(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function AssetIcon({ asset }: { asset: TimelineAsset }) {
  if (asset.kind === "image") return <ImageIcon size={16} />;
  if (asset.kind === "audio") return <Music size={16} />;
  return <FileText size={16} />;
}

export function TimelineAssets({
  assets,
  compact = false,
}: {
  assets?: TimelineAsset[];
  compact?: boolean;
}) {
  const { t } = useI18n();
  if (!assets?.length) return null;

  return (
    <section className={`timeline-assets ${compact ? "timeline-assets-compact" : ""}`}>
      {assets.map((asset) => {
        const href = assetUrl(asset.id);
        const downloadHref = assetUrl(asset.id, true);
        if (asset.presentation === "image") {
          return (
            <figure className="timeline-asset-image-card" key={asset.id}>
              <a
                className="timeline-asset-image-link"
                href={href}
                target="_blank"
                rel="noreferrer"
                title={t("openAsset")}
              >
                <img
                  src={href}
                  alt={asset.name}
                  loading="lazy"
                  decoding="async"
                />
              </a>
              <figcaption>
                <span>{asset.name}</span>
                <span>{formatBytes(asset.size)}</span>
                <a href={downloadHref} download>
                  <Download size={14} />
                  {t("downloadAsset")}
                </a>
              </figcaption>
            </figure>
          );
        }

        if (asset.kind === "audio") {
          return (
            <div className="timeline-asset-audio" key={asset.id}>
              <div className="timeline-asset-title">
                <Music size={15} />
                <span>{asset.name}</span>
              </div>
              <audio controls preload="metadata" src={href} />
              <a href={downloadHref} download>
                <Download size={14} />
                {t("downloadAsset")}
              </a>
            </div>
          );
        }

        const interactive = asset.presentation === "interactive";
        return (
          <div className="timeline-asset-file" key={asset.id}>
            <div className="timeline-asset-icon">
              <AssetIcon asset={asset} />
            </div>
            <div className="timeline-asset-copy">
              <strong>{asset.name}</strong>
              <span>
                {asset.mimeType} · {formatBytes(asset.size)}
                {asset.purpose === "source" ? ` · ${t("sourceAsset")}` : ""}
              </span>
            </div>
            <div className="timeline-asset-actions">
              <a href={href} target="_blank" rel="noreferrer">
                {interactive ? <ExternalLink size={14} /> : <FileText size={14} />}
                {t("openAsset")}
              </a>
              <a href={downloadHref} download>
                <Download size={14} />
                {t("downloadAsset")}
              </a>
            </div>
          </div>
        );
      })}
    </section>
  );
}
