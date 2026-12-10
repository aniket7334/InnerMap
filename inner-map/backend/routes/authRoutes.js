const router = require('express').Router();
const rateLimit = require('express-rate-limit');
const ctrl = require('../controllers/authController');
const { requireAuth } = require('../middleware/auth');
const { validateBody } = require('../middleware/validate');
const { asyncHandler } = require('../middleware/errorHandler');

// Slow down password guessing: 20 attempts per 15 minutes per IP.
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { message: 'Too many attempts. Please try again in a few minutes.' },
});

router.post(
  '/register',
  authLimiter,
  validateBody({ name: 'name', email: 'email', password: 'password' }),
  asyncHandler(ctrl.register)
);

router.post(
  '/login',
  authLimiter,
  validateBody({ email: 'email', password: 'requiredString' }),
  asyncHandler(ctrl.login)
);

// "Continue with Google" (Google Identity Services ID token)
router.get('/google/config', ctrl.googleConfig);
router.post('/google', authLimiter, asyncHandler(ctrl.googleSignIn));

router.get('/profile', requireAuth, asyncHandler(ctrl.getProfile));

router.put(
  '/profile',
  requireAuth,
  validateBody({
    name: ['name', { optional: true }],
    email: ['email', { optional: true }],
    newPassword: ['password', { optional: true }],
    locationHistoryEnabled: ['boolean', { optional: true }],
  }),
  asyncHandler(ctrl.updateProfile)
);

// Forgot password: emails a reset link; reset: sets the new password with the link's token.
router.post('/forgot-password', authLimiter, validateBody({ email: 'email' }), asyncHandler(ctrl.forgotPassword));
router.post(
  '/reset-password',
  authLimiter,
  validateBody({ token: 'requiredString', password: 'password' }),
  asyncHandler(ctrl.resetPassword)
);

// Delete the signed-in account and all its data (body: { confirm: 'DELETE' }).
router.delete('/account', requireAuth, authLimiter, asyncHandler(ctrl.deleteAccount));

module.exports = router;
