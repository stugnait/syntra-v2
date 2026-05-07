const backendUrl = process.env.BACKEND_URL || 'http://127.0.0.1:8000';
const allowedDevOrigins = [
  'localhost:3000',
  '127.0.0.1:3000',
  'multiply-rejoin-ethically.ngrok-free.dev',
  '*.ngrok-free.dev',
  '*.ngrok.app',
  '*.ngrok.io',
];

const nextConfig = {
  allowedDevOrigins,
  skipTrailingSlashRedirect: true,
};

export default nextConfig;
