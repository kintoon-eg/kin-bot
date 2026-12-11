// Which build is answering. Render exposes the commit it checked out, so a log
// line or a reply can name the exact code that produced it.
export const BUILD = String(process.env.RENDER_GIT_COMMIT || process.env.BUILD_SHA || 'dev').slice(0, 7);
