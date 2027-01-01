import { Router } from 'express';
import { z } from 'zod';
import { authenticate } from '../../middlewares/auth.middleware.js';
import { validate } from '../../middlewares/validate.middleware.js';
import { buildExcelBuffer, buildPdfBuffer } from '../../utils/tableExport.js';

const router = Router();

const exportSchema = z.object({
  format: z.enum(['xlsx', 'pdf']),
  filename: z.string().trim().min(1).max(120).default('export'),
  title: z.string().trim().min(1).max(160).default('Export'),
  subtitle: z.string().trim().max(240).optional().default(''),
  columns: z
    .array(
      z.object({
        key: z.string().trim().min(1).max(80),
        header: z.string().trim().min(1).max(120).optional(),
        title: z.string().trim().min(1).max(120).optional(),
      })
    )
    .min(1)
    .max(50),
  rows: z.array(z.record(z.any())).max(5000),
});

/**
 * @openapi
 * /exports/table:
 *   post:
 *     tags: [Exports]
 *     summary: Export tabular data as Excel (.xlsx) or Unicode PDF
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: Binary file download }
 */
router.post('/table', authenticate, validate({ body: exportSchema }), async (req, res, next) => {
  try {
    const payload = exportSchema.parse(req.body || {});
    const safeName = payload.filename.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/\.(xlsx|pdf)$/i, '') || 'export';

    if (payload.format === 'xlsx') {
      const buffer = await buildExcelBuffer(payload);
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="${safeName}.xlsx"`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      return res.send(buffer);
    }

    const pdfBuffer = await buildPdfBuffer(payload);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}.pdf"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    return res.send(pdfBuffer);
  } catch (err) {
    return next(err);
  }
});

export default router;
