// Outgoing email over SMTP (nodemailer). Used for password reset links.
const nodemailer = require('nodemailer');
const { mail } = require('../config/env');

let transport = null;

function isConfigured() {
  return Boolean(mail.host && mail.from);
}

function getTransport() {
  if (!transport) {
    transport = nodemailer.createTransport({
      host: mail.host,
      port: mail.port,
      secure: mail.port === 465,
      auth: mail.user ? { user: mail.user, pass: mail.pass } : undefined,
    });
  }
  return transport;
}

async function sendMail({ to, subject, text, html }) {
  if (!isConfigured()) throw new Error('Email is not configured (SMTP_HOST / MAIL_FROM)');
  await getTransport().sendMail({ from: `InnerMap <${mail.from}>`, to, subject, text, html });
}

module.exports = { isConfigured, sendMail };
