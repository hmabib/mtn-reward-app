# Image statique pour la MTN AI Reward Agent Suite
# Build :  docker build -t mtn-reward-app .
# Run   :  docker run -p 8080:80 mtn-reward-app
FROM nginx:alpine

# Application statique (HTML/CSS/JS + data.js + assets)
COPY index.html styles.css app.js data.js /usr/share/nginx/html/
COPY assets/ /usr/share/nginx/html/assets/

# L'endpoint OpenAI /api/chat est une function serverless Vercel ;
# en conteneur Docker seule la partie statique est servie (le Copilot
# bascule automatiquement sur le moteur local).
EXPOSE 80
HEALTHCHECK --interval=30s --timeout=3s CMD wget -q -O /dev/null http://127.0.0.1/ || exit 1
