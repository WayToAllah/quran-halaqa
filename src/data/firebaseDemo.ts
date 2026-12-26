// Shared by the teacher SDK and the parent's SDK-free REST client.
// A demo build must never silently fall through to the production project.
export const isFirebaseDemo = import.meta.env.MODE === 'firebase-demo';
if (isFirebaseDemo && !import.meta.env.DEV) {
  throw new Error('The Firebase demo is local development only.');
}
// Reserve this loopback origin in development. A regular Vite server picking
// the same port must not accept a demo user's credentials on the live project.
if (import.meta.env.DEV && typeof window !== 'undefined') {
  const atDemoOrigin = window.location.origin === 'http://127.0.0.1:5179';
  if (atDemoOrigin !== isFirebaseDemo) {
    throw new Error('Use npm run dev:firebase-demo for the dedicated 127.0.0.1:5179 origin.');
  }
}

export const demo = isFirebaseDemo
  ? {
      project: { projectId: 'demo-halaqa-v4', apiKey: 'local-demo-only' },
      firestorePort: 8189,
      authURL: 'http://127.0.0.1:9198',
    }
  : undefined;
