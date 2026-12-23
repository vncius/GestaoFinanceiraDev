import { Router } from 'express';
import { asyncHandler } from '../../shared/utils/async-handler';
import { controllers } from '../../container';

// Só com o cookie do navegador: a lista de rotas dos tokens
// (api-token-routes.ts) não inclui estas, então um token não cria outro.
const router = Router();
const controller = controllers.apiTokens;

router.get('/', asyncHandler((req, res) => controller.list(req, res)));
router.post('/', asyncHandler((req, res) => controller.create(req, res)));
router.delete('/:id', asyncHandler((req, res) => controller.revoke(req, res)));

export default router;
