import express from 'express';
import { body } from 'express-validator';
import { AppError, asyncHandler } from '../middleware/errors.js';
import { validateRequest } from '../middleware/validation.js';

export function createFeedbackRouter(db, broker, authenticate) {
  const router = express.Router();
  router.use(authenticate);

  router.get('/', asyncHandler(async (req, res) => {
    const where = ['1=1'];
    const params = [];

    if (req.user.role === 'patient') {
      where.push('f.user_id = ?');
      params.push(req.user.id);
    } else if (req.user.role === 'doctor') {
      where.push('f.doctor_id = ?');
      params.push(req.user.doctor_id);
    } else if (!['admin', 'department_admin'].includes(req.user.role)) {
      throw new AppError(403, 'Access denied to feedback.');
    }

    const feedback = db.all(
      `SELECT f.*, u.full_name as patient_name, du.full_name as doctor_name
       FROM patient_feedback f
       JOIN users u ON u.id = f.user_id
       LEFT JOIN doctor_profiles doc ON doc.id = f.doctor_id
       LEFT JOIN users du ON du.id = doc.user_id
       WHERE ${where.join(' AND ')}
       ORDER BY f.created_at DESC
       LIMIT 100`,
      params
    );
    res.json({ feedback });
  }));

  router.post(
    '/',
    [
      body('rating').isInt({ min: 1, max: 5 }).withMessage('Rating must be between 1 and 5.'),
      body('comment').notEmpty().withMessage('Comment is required.')
    ],
    validateRequest,
    asyncHandler(async (req, res) => {
      if (req.user.role !== 'patient' && req.user.role !== 'admin') {
        throw new AppError(403, 'Only patients can submit feedback.');
      }
      const patientId = req.user.patient_id || db.get('SELECT id FROM patient_profiles WHERE user_id = ?', [req.user.id])?.id;
      const doctorId = req.body.doctor_id ? Number(req.body.doctor_id) : null;
      const appointmentId = req.body.appointment_id ? Number(req.body.appointment_id) : null;
      const rating = Number(req.body.rating);
      const comment = String(req.body.comment).trim();

      const result = db.run(
        `INSERT INTO patient_feedback (patient_id, user_id, doctor_id, appointment_id, rating, comment)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [patientId || null, req.user.id, doctorId, appointmentId, rating, comment]
      );

      const newFeedback = db.get('SELECT * FROM patient_feedback WHERE id = ?', [result.lastInsertRowid]);

      broker?.publish({
        event_type: 'feedback.created',
        payload: newFeedback,
        target_role: 'doctor',
        target_user_id: doctorId ? db.get('SELECT user_id FROM doctor_profiles WHERE id = ?', [doctorId])?.user_id : null
      });

      res.status(201).json({ feedback: newFeedback });
    })
  );

  return router;
}
