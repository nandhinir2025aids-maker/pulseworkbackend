import User from '../models/User.js';
import { generateToken, setAuthCookie, clearAuthCookie } from '../utils/jwt.js';
import logger from '../utils/logger.js';

export const register = async (req, res, next) => {
  try {
    const { name, email, password } = req.body;
    const normalizedEmail = email.toLowerCase().trim();

    const existingUser = await User.findOne({ email: normalizedEmail });
    if (existingUser) {
      return res.status(409).json({
        success: false,
        message: 'An account with this email already exists.',
      });
    }

    // Bootstrap the very first workspace account as ADMIN; all subsequent public signups are MEMBER
    const userCount = await User.countDocuments();
    const assignedRole = userCount === 0 ? 'ADMIN' : 'MEMBER';

    const user = await User.create({
      name: name.trim(),
      email: normalizedEmail,
      password,
      role: assignedRole,
    });

    const token = generateToken(user._id, user.role);
    setAuthCookie(res, token);

    logger.info('User registered', {
      action: 'REGISTER',
      userId: user._id.toString(),
      email: user.email,
      role: user.role,
      endpoint: req.originalUrl,
    });

    res.status(201).json({
      success: true,
      message: 'Account created successfully.',
      user: user.toSafeObject(),
    });
  } catch (error) {
    next(error);
  }
};

export const login = async (req, res, next) => {
  try {
    const { email, password } = req.body;
    const normalizedEmail = email.toLowerCase().trim();

    const user = await User.findOne({ email: normalizedEmail }).select('+password');
    if (!user) {
      logger.warn('Failed login attempt (unknown email)', {
        action: 'LOGIN_FAILED',
        email: normalizedEmail,
        endpoint: req.originalUrl,
      });
      return res.status(401).json({
        success: false,
        message: 'Invalid email or password',
      });
    }

    if (!user.isActive) {
      return res.status(403).json({
        success: false,
        message: 'Your account has been deactivated. Contact an administrator.',
      });
    }

    const isPasswordValid = await user.comparePassword(password);
    if (!isPasswordValid) {
      logger.warn('Failed login attempt (wrong password)', {
        action: 'LOGIN_FAILED',
        userId: user._id.toString(),
        email: normalizedEmail,
        endpoint: req.originalUrl,
      });
      return res.status(401).json({
        success: false,
        message: 'Invalid email or password',
      });
    }

    user.lastSeen = new Date();
    await user.save({ validateBeforeSave: false });

    const token = generateToken(user._id, user.role);
    setAuthCookie(res, token);

    logger.info('User logged in', {
      action: 'LOGIN',
      userId: user._id.toString(),
      email: user.email,
      role: user.role,
      endpoint: req.originalUrl,
    });

    res.status(200).json({
      success: true,
      message: 'Logged in successfully.',
      user: user.toSafeObject(),
    });
  } catch (error) {
    next(error);
  }
};

export const logout = async (req, res) => {
  clearAuthCookie(res);

  logger.info('User logged out', {
    action: 'LOGOUT',
    userId: req.user?._id?.toString() || null,
    endpoint: req.originalUrl,
  });

  res.status(200).json({
    success: true,
    message: 'Logged out successfully.',
  });
};

export const getMe = async (req, res) => {
  res.status(200).json({
    success: true,
    user: req.user.toSafeObject(),
  });
};

