import type { Metadata } from "next";
import { cppVideos, vimeoEmbed, type CppVideo } from "@/lib/cppVideos";

export const metadata: Metadata = { title: "CPP videos", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

// CPP-only videos from James, hosted on Vimeo and playable only on labb.com.
export default async function MemberVideos() {
  const videos = await cppVideos(true);
  const sections = new Map<string, CppVideo[]>();
  for (const v of videos) sections.set(v.category || "Videos", [...(sections.get(v.category || "Videos") || []), v]);
  return (
    <section className="section" style={{ paddingTop: 32 }}>
      <div className="wrap">
        <h1 style={{ fontSize: "1.8rem", margin: 0 }}>Videos</h1>
        <p style={{ margin: "6px 0 22px" }}>Training and updates from Labb for Channel Partner Program members. These videos are for CPP members only, so please don&apos;t share them outside your team.</p>
        {!videos.length && <p className="hero-card">No videos yet. New videos will show up here.</p>}
        {[...sections.entries()].map(([name, list]) => (
          <div key={name} style={{ marginBottom: 32 }}>
            {sections.size > 1 || name !== "Videos" ? <h2 style={{ fontSize: "1.3rem", margin: "0 0 12px" }}>{name}</h2> : null}
            <div className="cv-grid">
              {list.map((v) => (
                <article key={v.id} className="hero-card cv-item">
                  <div className="cv-frame"><iframe src={vimeoEmbed(v.vimeo_id, v.vimeo_hash)} title={v.title} loading="lazy" allow="autoplay; fullscreen; picture-in-picture" allowFullScreen /></div>
                  <h3>{v.title}</h3>
                  {v.description && <p>{v.description}</p>}
                </article>
              ))}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
