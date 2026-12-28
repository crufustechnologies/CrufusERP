const app = require('./app');
const { port } = require('./config');
app.listen(port, () => console.log(`CRUFUS ERP API on http://localhost:${port}`));
