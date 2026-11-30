// Runs once, on an empty data volume. The app gets its own user, limited to its own database.
db.getSiblingDB('planform').createUser({
  user: 'planform',
  pwd: process.env.MONGO_APP_PASSWORD,
  roles: [{ role: 'readWrite', db: 'planform' }],
});
