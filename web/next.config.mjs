/** Static export: the same build is served by FastAPI and loaded by the desktop app. */
const config = {
  output: "export",
  trailingSlash: true,
  images: { unoptimized: true },
  reactStrictMode: true,
  devIndicators: false,
};
export default config;
