import jwt from "jsonwebtoken";
import { recordWriteContext } from "../services/recordConcurrency.js";
import { auditContext } from "../services/auditCapture.js";

import { JWT_SECRET } from "../config/env.js";
import User from "../models/userModel.js";
import {
  getSettings,
  roleAccess,
  roleHasAccess,
} from "../services/settingsService.js";

export const protectRoute = async (req, res, next) => {
  try {
    const session = req.cookies.session;

    if (!session) {
      res.status(401).json({
        message: "Unauthorized: No token found",
      });
      return;
    }

    const decoded = jwt.verify(session, JWT_SECRET);

    req.user = decoded;
    req.user.userId = decoded.userId || decoded.sub;

    if (!req.user.userId) {
      res.status(401).json({
        message: "Unauthorized: Invalid session identity",
      });
      return;
    }

    const user = await User.findById(req.user.userId).select(
      "role firstname lastname isActive isArchived removedAt mustChangePassword tokenVersion",
    );
    if (!user || user.removedAt) {
      res.status(403).json({
        message: "This account no longer exists.",
      });
      return;
    }
    if (!user.isActive) {
      res.status(403).json({
        message:
          "Your account is pending approval or has been deactivated. Contact the clinic administrator.",
      });
      return;
    }

    if ((decoded.tokenVersion ?? 0) !== (user.tokenVersion ?? 0)) {
      res.status(401).json({
        message: "Unauthorized: Session has been invalidated",
      });
      return;
    }

    req.user.role = user.role;
    const writeContext = recordWriteContext.getStore();
    if (writeContext?.target === "User:self")
      writeContext.target = `User:${req.user.userId}`;
    const context = auditContext.getStore();
    if (context)
      context.actor = {
        actorId: req.user.userId,
        actorRole: user.role,
        actorName:
          `${user.firstname || ""} ${user.lastname || ""}`.trim() || "User",
      };
    const requestPath = req.originalUrl
      .split("?")[0]
      .replace(/^\/api\/v1(?=\/|$)/, "");
    const allowedDuringPasswordChange = [
      "/auth/me",
      "/auth/change-password",
      "/auth/logout",
    ].includes(requestPath);
    if (user.mustChangePassword && !allowedDuringPasswordChange) {
      res.status(403).json({
        message: "Change your temporary password before continuing.",
      });
      return;
    }

    next();
  } catch {
    res.status(401).json({
      message: "Unauthorized: Invalid or expired token",
    });
  }
};

export function requireRole(...roles) {
  return async (req, res, next) => {
    const user = await User.findById(req.user.userId).select(
      "role isActive isArchived removedAt",
    );
    if (user?.removedAt) {
      res.status(403).json({
        message: "This account no longer exists.",
      });
      return;
    }
    if (user && !user.isActive) {
      res.status(403).json({
        message:
          "Your account is pending approval or has been deactivated. Contact the clinic administrator.",
      });
      return;
    }
    if (!user || !roles.includes(user.role)) {
      res
        .status(403)
        .json({ message: "You do not have access to this workspace." });
      return;
    }
    req.user.role = user.role;
    next();
  };
}

export function requireAccess(area) {
  return requirePermission(area, "read");
}

export function requirePermission(area, action) {
  return async (req, res, next) => {
    try {
      const settings = await getSettings();
      if (req.user.role !== "admin") {
        const access = roleAccess(settings)[String(req.user.role)];
        if (
          access?.[area]?.read !== true ||
          access?.[area]?.[action] !== true
        ) {
          res.status(403).json({
            message: `Your role does not have ${action} access to this area.`,
          });
          return;
        }
      } else if (!roleHasAccess(settings, String(req.user.role), area)) {
        res.status(403).json({
          message: "Your role does not have access to this area.",
        });
        return;
      }
      next();
    } catch (error) {
      next(error);
    }
  };
}
