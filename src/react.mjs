import * as React from "react";
import {loadView} from "./index.mjs";
import {createAnatomyComponent} from "./react-factory.mjs";

export const Anatomy = createAnatomyComponent(React, loadView);
export default Anatomy;
