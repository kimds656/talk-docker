const swaggerJsdoc = require('swagger-jsdoc');
const swaggerUi    = require('swagger-ui-express');
const path         = require('path');
const fs           = require('fs');
const yaml         = require('js-yaml');

// ── YAML spec 로드 ────────────────────────────────────────────
const loadSpec = () => {
  const yamlPath = path.join(__dirname, 'talk.yaml');
  if (fs.existsSync(yamlPath)) {
    return yaml.load(fs.readFileSync(yamlPath, 'utf8'));
  }
  return null;
};

const spec = loadSpec() || {
  openapi: '3.0.0',
  info: { title: 'assetTalk API', version: '1.0.0' },
};

// ── Swagger UI 등록 ───────────────────────────────────────────
const setupSwagger = (app) => {
  app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(spec, {
    customSiteTitle: 'assetTalk API Docs',
    customCss: `
      .topbar { background: #1A3A5C !important; }
      .topbar-wrapper img { display: none; }
      .topbar-wrapper::after {
        content: 'assetTalk API'; color: #fff;
        font-size: 18px; font-weight: 500; margin-left: 16px;
      }
      .swagger-ui .info .title { color: #1A3A5C; }
    `,
    swaggerOptions: {
      persistAuthorization: true,
      displayRequestDuration: true,
      docExpansion: 'none',
      filter: true,
      tagsSorter: 'alpha',
      operationsSorter: 'alpha',
    },
  }));

  // JSON spec 직접 다운로드
  app.get('/api-docs.json', (req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.send(spec);
  });

  console.log('[assetTalk] Swagger UI: http://localhost:8080/api-docs');
};

module.exports = { setupSwagger };
