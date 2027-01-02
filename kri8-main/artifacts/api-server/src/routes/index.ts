import { Router, type IRouter } from "express";
import healthRouter from "./health";
import usersRouter from "./users";
import accountRouter from "./account";
import ideasRouter from "./ideas";
import profileRouter from "./profile";
import socialRouter from "./social";
import trendsRouter from "./trends";
import internalRouter from "./internal";

const router: IRouter = Router();

router.use(healthRouter);
router.use("/users", usersRouter);
router.use("/users", accountRouter);
router.use("/ideas", ideasRouter);
router.use("/profile", profileRouter);
router.use("/social", socialRouter);
router.use("/trends", trendsRouter);
router.use("/internal", internalRouter);

export default router;
