// In-app notification + queued e-mail (outbox pattern: written in the same transaction
// as the business change, delivered later by the worker through the mail adapter).
async function notify(db, { userId, type, title, message, link = null, email = true }) {
  await db.query(
    `INSERT INTO notifications (user_id, type, title, message, link) VALUES ($1,$2,$3,$4,$5)`,
    [userId, type, title, message, link],
  );
  if (email) {
    await db.query(
      `INSERT INTO email_outbox (to_email, subject, body)
       SELECT email, $2, $3 FROM users WHERE id = $1`,
      [userId, `TripSphere: ${title}`, message],
    );
  }
}
module.exports = notify;
