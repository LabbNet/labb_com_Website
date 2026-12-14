import type { Metadata } from "next";
import { AdminBar, Flash } from "@/components/AdminBar";
import { fmtDate, readFlash, requireAdmin } from "@/lib/admin";
import { cppVideos, vimeoEmbed, vimeoLink, type CppVideo } from "@/lib/cppVideos";

export const metadata: Metadata = { title: "CPP videos", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

// CPP-only videos: James records them, uploads to Vimeo, and publishes them here for the CPP portal's Videos tab.
export default async function AdminCppVideos() {
  await requireAdmin("/admin/cpp-videos");
  const [videos, flash] = await Promise.all([cppVideos(false), readFlash()]);
  const categories = [...new Set(videos.map((v) => v.category).filter(Boolean))] as string[];
  const form = (v?: CppVideo) => (
    <form action="/api/admin/cpp-videos" method="post" className="cv-form">
      <input type="hidden" name="action" value={v ? "edit" : "add"} />
      {v && <input type="hidden" name="id" value={v.id} />}
      <div className="field full"><label>Vimeo link<input name="vimeo" required defaultValue={v ? vimeoLink(v.vimeo_id, v.vimeo_hash) : ""} placeholder="https://vimeo.com/123456789" /></label></div>
      <div className="field full"><label>Title<input name="title" required maxLength={200} defaultValue={v?.title || ""} /></label></div>
      <div className="field full"><label>Description (optional)<textarea name="description" rows={3} maxLength={3000} defaultValue={v?.description || ""} /></label></div>
      <div className="field"><label>Section (optional)<input name="category" maxLength={80} defaultValue={v?.category || ""} list="cv-cats" placeholder="Getting started" /></label></div>
      <div className="field"><label>Order in section<input name="sort" type="number" min={0} max={9999} defaultValue={v?.sort ?? 0} /></label></div>
      <label className="check full"><input type="checkbox" name="published" value="1" defaultChecked={v ? v.published : true} /><span>Published (CPP members can watch it)</span></label>
      <button className="btn btn-primary btn-sm" type="submit">{v ? "Save video" : "Add video"}</button>
    </form>
  );
  return (
    <>
      <AdminBar title="CPP videos" current="/admin/cpp-videos" />
      <section className="section" style={{ paddingTop: 28 }}>
        <div className="wrap" style={{ maxWidth: 1000 }}>
          <Flash flash={flash} />
          <datalist id="cv-cats">{categories.map((c) => <option key={c} value={c} />)}</datalist>
          <div className="hero-card" style={{ marginBottom: 24 }}>
            <h2 className="form-title" style={{ marginTop: 0 }}>Add a video</h2>
            <p className="form-sub">Upload the video to Vimeo first, then paste its link here. CPP members watch it on the <strong>Videos</strong> tab of the CPP portal.</p>
            {form()}
            <details className="outlook-how" style={{ marginTop: 14 }}>
              <summary>Vimeo settings so only CPP members can watch</summary>
              <ol>
                <li>In Vimeo, open the video and go to <strong>Share</strong> (or <strong>Privacy</strong>).</li>
                <li>Set <strong>Who can watch</strong> to <strong>Unlisted</strong> or <strong>Hide from Vimeo</strong>, so it never shows up on vimeo.com or in search.</li>
                <li>Under <strong>Where can this be embedded</strong>, choose <strong>Specific domains</strong> and add <strong>labb.com</strong> and <strong>www.labb.com</strong>.</li>
                <li>Copy the video&apos;s link and paste it above.</li>
              </ol>
              <p className="fine" style={{ textAlign: "left" }}>With that set, the video plays only inside the CPP portal, which needs a CPP member sign-in. A link shared outside labb.com won&apos;t play.</p>
            </details>
          </div>
          <h2 style={{ fontSize: "1.3rem" }}>Videos ({videos.length})</h2>
          {!videos.length && <p className="fine" style={{ textAlign: "left" }}>No videos yet.</p>}
          <div className="cv-admin-list">
            {videos.map((v) => (
              <div key={v.id} className="hero-card cv-admin-item">
                <div className="cv-frame"><iframe src={vimeoEmbed(v.vimeo_id, v.vimeo_hash)} title={v.title} loading="lazy" allow="autoplay; fullscreen; picture-in-picture" allowFullScreen /></div>
                <div>
                  <h3 style={{ margin: "0 0 4px" }}>{v.title} {v.published ? <span className="status s-active">Published</span> : <span className="status s-invited">Draft</span>}</h3>
                  <p className="fine" style={{ textAlign: "left", margin: "0 0 8px" }}>{v.category ? `${v.category} · ` : ""}order {v.sort} · added {fmtDate(v.created_at)}</p>
                  {v.description && <p style={{ margin: "0 0 8px" }}>{v.description}</p>}
                  <div style={{ display: "flex", gap: 14, flexWrap: "wrap" }}>
                    <form action="/api/admin/cpp-videos" method="post"><input type="hidden" name="id" value={v.id} /><input type="hidden" name="action" value={v.published ? "unpublish" : "publish"} /><button className="linkish" type="submit">{v.published ? "Hide from CPP members" : "Publish"}</button></form>
                    <form action="/api/admin/cpp-videos" method="post"><input type="hidden" name="id" value={v.id} /><input type="hidden" name="action" value="delete" /><button className="linkish lc-del" type="submit">Remove</button></form>
                  </div>
                  <details style={{ marginTop: 8 }}><summary className="fine" style={{ cursor: "pointer" }}>Edit</summary>{form(v)}</details>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>
    </>
  );
}
