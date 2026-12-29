// Pick, the only wrapper of Select.
import { Dialog, Select } from '@base-ui/react';
import { Select as Direct } from '@base-ui/react/select';
import { useState } from 'react'; // expect: @typescript-eslint/no-restricted-imports
import { useOptimistic } from 'react'; // expect: @typescript-eslint/no-restricted-imports
import React from 'react'; // expect: @typescript-eslint/no-restricted-imports
import { jsx } from 'react/jsx-runtime'; // expect: @typescript-eslint/no-restricted-imports
import { useFormStatus } from 'react-dom'; // expect: @typescript-eslint/no-restricted-imports
export const all: readonly unknown[] = [useState, useOptimistic, React, jsx, useFormStatus]; // expect: no-restricted-syntax
export const Pick = () => <Dialog.Root><Dialog.Trigger>열기</Dialog.Trigger><Select.Root><Direct.Trigger>고르기</Direct.Trigger></Select.Root></Dialog.Root>;
